// Rehearse the actual release in a disposable Penguin home. Do not pass
// a real project path to install, recovery or the compiled workbench.
import {mkdtempSync,mkdirSync,rmSync,renameSync,readdirSync,existsSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {tmpdir,homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const repo=resolve(import.meta.dirname,'..');
const seed=join(repo,'dist/ema-friends-8O5aQI/package');
const previous=join(repo,'dist/ema-friends-1A2PdC/package');
// Workers inherit --import, including the ones inspecting the synthetic model routes.
const offline='data:text/javascript,'+encodeURIComponent(`
  import {Socket} from 'node:net';
  Socket.prototype.connect=globalThis.fetch=()=>{throw Error('Network disabled');};
`);
if (!process.argv[2]) {
  function rehearse(mode) {
    const dir=mkdtempSync(join(tmpdir(),'ema-rehearsal-'));
    try {
      execFileSync(process.execPath,['--import',offline,import.meta.filename,mode],{cwd:dir,stdio:'inherit',timeout:60000,env:{
        HOME:dir,TMPDIR:dir,PENGUIN_HOME:join(dir,'host'),PENGUIN_MACHINE_HOME:join(dir,'machine'),
        PENGUIN_LIB:resolve(process.env.PENGUIN_LIB??join(homedir(),'.penguin/lib'))}});
    } finally {rmSync(dir,{recursive:true,force:true});}
  }
  assert.ok(existsSync(seed),'Required 0.5.6 seed missing: 8O5aQI');
  assert.ok(existsSync(previous),'Required 0.6.6 predecessor missing: F83Wpx');
  rehearse('legacy-069');
  rehearse('isolated');
  rehearse('online-060');
  rehearse('solo-ok');
  rehearse('solo-drift');
} else {
  const soloProbe=['solo-ok','solo-drift'].includes(process.argv[2]);
  const online=process.argv[2]==='online-060'||soloProbe;
  assert.ok(online || ['isolated','legacy-069'].includes(process.argv[2]));
  assert.match(process.cwd(),/\/ema-rehearsal-[a-zA-Z0-9]{6}$/);
  assert.equal(process.env.HOME,process.cwd());assert.equal(process.env.PENGUIN_HOME,resolve('host'));
  assert.equal(process.env.PENGUIN_MACHINE_HOME,resolve('machine'));
  assert.ok(process.execArgv.includes(offline));
  const {root,projectId,agentId,folder,sdkPath}=await import('../plugin/workbenches/ema-friends/lib/local.mjs');
  const sdk=await import(sdkPath);
  const {release,readBundle}=await import('./friends-release.mjs');
  const {acquireWriter,withMaintenance}=await import('../src/town-maintenance.mjs');
  const {recoverTown}=await import('../src/town-archive.mjs');
  const {DatabaseSync}=await import('node:sqlite');
  const bundle=readBundle(join(repo,'dist'));
  const base=sdk.workbenchesDir(root,projectId,agentId),target=join(base,'ema-friends');
  const run=options=>release({sdk,root,projectId,agentId,folder,bundle,withMaintenance,...options});
  mkdirSync(dirname(base),{recursive:true});
  const solo=join(repo,'dist/ema-friends-upXshy/package');
  const legacy=!online && existsSync(solo);
  const host={dataPaths:()=>({dataDir:sdk.workbenchDataDir(root,projectId,agentId,'ema-friends')})};
  const currentService=()=>import(join(target,'lib-v0617/service.mjs'));
  const oldService=()=>import(join(target,'lib-v065/service.mjs'));
  const flash='deepseek/deepseek-v4-flash',pro='deepseek/deepseek-v4-pro';
  const defaults={chatModel:flash,lifeModel:flash};
  if (online) {
    const config=sdk.projectConfigPath(root,projectId);
    assert.equal(config,resolve('host','projects',projectId,'.project_config.toml'));
    mkdirSync(dirname(config),{recursive:true});
    writeFileSync(config,`[providers.deepseek]
client_type = "deepseek-official"
api_key = "fixture-only-key"
${[flash,pro].map(route=>`
[[models]]
provider = "deepseek"
model_id = "${route.split('/')[1]}"
context_window = 1000000
max_output_tokens = 8192

[models.pricing]
unit = "usd_per_mtok"
cache_read = 0.1
cache_write = 0.14
output = 0.28
`).join('')}`,{flag:'wx',mode:0o600});
  }
  let api;
  function assertWriterHeld() {
    // Release the probe immediately if exclusion unexpectedly fails.
    assert.throws(()=>acquireWriter(folder)(),/WRITER_BUSY/);
  }
  const verified=new Set();
  function verifyNewBackups(people,version) {
    const names=readdirSync(join(folder,'backups')).filter(name=>!verified.has(name));
    assert.ok(names.length,'Expected a fresh backup for this switch');
    for (const name of names) {
      const result=recoverTown({folder,projectId,worldInstanceId:'seaside-town-1',name});
      assert.equal(result.status,'verified');
      assert.equal(result.counts.town_people,people);
      assert.equal(result.counts.gate_attempt,0);
      assert.equal(result.version,version);
      verified.add(name);
    }
    return names;
  }
  async function switchOnline(version) {
    assertWriterHeld();
    const result=await run({apply:true});
    assert.equal(result.from,'0.6.5');
    assert.equal(result.to,'0.6.17');
    assert.equal(result.rollbackVersion,'0.6.5');
    assert.deepEqual(readdirSync(target).filter(name=>name.startsWith('lib')),['lib-v0617']);
    assertWriterHeld();
    verifyNewBackups(1,version);
    // Mimic Penguin starting the new module before disposing the old one.
    const {service}=await currentService();
    const replacement=service(host);
    try {
      const early=await Promise.race([replacement.then(()=>true),delay(2300,false)]);
      assert.equal(early,false,`Replacement started while ${result.from} held the writer`);
      assertWriterHeld();
    } finally {
      await api.close();
      api=await replacement;
    }
    assertWriterHeld();
  }
  async function scopeHeaders() {
    if (!api.pulse) return {};
    const scope=(await api.handle({method:'GET',path:'/town/worlds'})).body?.worlds?.[0];
    return scope?{'x-ema-world':scope.worldInstanceId,'x-ema-generation':String(scope.runGeneration),'x-ema-scope':scope.scope}:{};
  }
  async function state() {
    const res=await api.handle({path:'/town/state',method:'GET',headers:await scopeHeaders()});
    assert.equal(res.status,200);return res.body;
  }
  // Compare the fields retained in observation mode and the entire usage history.
  function checkContinuity(current,previous,predecessor=false) {
    assert.equal(current.version,previous.version);
    assert.equal(current.shared.pending,0);
    assert.equal(current.budgetMode,'observe');
    assert.deepEqual(current.shared,{attempts:0,spent:0,month:0,monthReserved:0,pending:0});
    assert.equal(previous.shared.pending,0);
    assert.equal(current.people.length,1);
    const person=current.people[0];
    const {pending:amount,unknown,quotes,...usage}=person.usage;
    assert.equal(amount,0);assert.equal(unknown,0);assert.deepEqual(quotes,{});
    assert.equal(usage.attempts,0);
    const {settings,baseline,growth:priorGrant,historyVersion:priorHistory,...rest}=previous.people[0];
    const {growth,historyVersion,...resident}=person;
    if (predecessor) assert.equal(growth,undefined);
    else {assert.match(growth.authority,/^[a-f0-9]{64}$/);assert.deepEqual(Object.keys(growth.views).sort(),['all','diary','growth','memory','memos','plans','profile','relations']);assert.match(historyVersion,/^[a-f0-9]{64}$/);}
    const {chatModel,lifeModel,thinking,sharing}=settings;
    assert.deepEqual(resident,{...rest,baseline:baseline??{source:'unknown',lockVersion:null},settings:{chatModel,lifeModel,thinking,sharing}});
    for (const snapshot of [previous,current]) {
      assert.deepEqual(snapshot.models.map(m=>m.id).sort(),[flash,pro]);
      assert.ok(snapshot.models.every(m=>Number.isFinite(m.reservation) && m.reservation>0));
    }
  }
  // Only the isolated fixture and its restores are inspected. Never boot a quarantined copy.
  function inspect(dir,read) {
    const db=new DatabaseSync(join(dir,'town.sqlite'),{readOnly:true});
    try {
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
      return read(db);
    } finally {db.close();}
  }
  function migrationState(dir=folder) {
    return inspect(dir,db=>{
      const one=sql=>db.prepare(sql).get();
      const rows=table=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)
        ? db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all() : [];
      assert.equal(one('PRAGMA integrity_check').integrity_check,'ok');
      assert.equal(one('PRAGMA foreign_key_check'),undefined);
      const store=one('SELECT database_id,recovery_generation FROM ema_store');
      assert.equal(store.recovery_generation,dir===folder?1:2);
      assert.equal(one('SELECT count(*) n FROM gate_attempt').n,0);
      assert.equal(one('SELECT count(*) n FROM town_channel_outbox').n,0);
      assert.equal(one('SELECT count(*) n FROM people').n,1);
      const actor=one(`SELECT p.personaId,p.permissionVersion,p.runtimeGeneration,p.tools,p.toolCatalogVersion,
        p.toolCatalogDigest,t.session FROM people p JOIN town_people t ON t.id=p.personaId WHERE p.enabled=1`);
      assert.equal(actor.personaId,'sea');
      return {id:store.database_id,actor,body:one("SELECT * FROM mat_bodies WHERE personaId='sea'"),
        rules:rows('mat_body_rule_state'),grants:rows('tool_migrations'),receipts:rows('town_feature_upgrades'),
        facilities:db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_facilities'").get()
          ? db.prepare('SELECT id,name,placeId,template,capacity,affordances,rule,source,revision FROM world_facilities ORDER BY id').all()
          : db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='entity_fixtures'").get()
            ? db.prepare("SELECT e.id,e.name,e.placeId,ef.template,ef.capacity,ef.affordances,e.rule,ef.source,e.revision FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE ef.source <> 'built_in' ORDER BY e.id").all()
            : [],
        sights:rows('world_sights'),continuity:rows('cognition_continuity')};
    });
  }
  async function rehearseApproval(before,legacyState) {
    const lib=join(target,'lib-v0617');
    const {service}=await currentService();
    const {previewM2M3Upgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const {default:world}=await import(join(lib,'seaside.json'),{with:{type:'json'}});
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-m2-m3-058.json');
    const cutover=inspect(folder,db=>db.prepare('SELECT tick FROM world_clock').get().tick);
    const preview=()=>inspect(folder,db=>previewM2M3Upgrade({db,projectId,worldInstanceId,world,authorizeTools:true,cutover}));
    assertWriterHeld();assert.equal(existsSync(request),false);
    assert.deepEqual(migrationState(),legacyState);
    await api.close();
    // Approval binds the tick and revision. Keep the writer stopped from preview
    // through the verified backup; only the packaged service may apply the plan.
    async function snapshot(label,version,expected,stage) {
      await withMaintenance(folder,()=>{
        assertWriterHeld();
        const names=verifyNewBackups(1,version);
        assert.equal(names.length,1);
        const copy=resolve('restored-'+label);
        const spec={folder,projectId,worldInstanceId,name:names[0],target:copy};
        assert.equal(recoverTown(spec).status,'ready');
        assert.equal(recoverTown({...spec,apply:true}).status,'restored-isolated');
        assert.equal(recoverTown({...spec,apply:true}).status,'already-restored');
        assert.deepEqual(migrationState(copy),expected);
        assert.deepEqual(migrationState(),expected);
        stage?.();
      });
    }
    const plan=preview();
    assert.equal(plan.status,'ready');assert.equal(plan.toRule,2);
    assert.equal(plan.actors.length,1);assert.equal(plan.actors[0].personaId,'sea');
    assert.match(plan.actors[0].previewDigest,/^[a-f0-9]{64}$/);
    await snapshot('before',before.version,legacyState,()=>{
      assert.deepEqual(preview(),plan);
      writeFileSync(request,JSON.stringify({approval:plan.approval,cutover,expires:Date.now()+240000}),
        {flag:'wx',mode:0o600,flush:true});
    });
    api=await service(host);assertWriterHeld();
    const after=await state(),converted=migrationState();
    checkContinuity(after,{...before,version:before.version+1});
    assert.equal(after.fault,false);
    const {actor,body,rules,grants,receipts,facilities,sights,continuity}=converted;
    assert.equal(converted.id,legacyState.id);
    assert.equal(actor.session,legacyState.actor.session);
    assert.equal(actor.toolCatalogVersion,'ema-tools/3');
    assert.equal(actor.permissionVersion,legacyState.actor.permissionVersion+1);
    assert.equal(actor.runtimeGeneration,legacyState.actor.runtimeGeneration+1);
    assert.deepEqual(JSON.parse(actor.tools),[...JSON.parse(legacyState.actor.tools),'focus']);
    assert.equal(body.rule,2);assert.equal(body.revision,legacyState.body.revision+1);
    assert.equal(rules.length,1);assert.equal(rules[0].rule,2);
    assert.equal(grants.length,1);assert.equal(grants[0].previewDigest,plan.actors[0].previewDigest);
    assert.equal(grants[0].catalogDigest,actor.toolCatalogDigest);
    assert.equal(continuity.length,1);assert.equal(continuity[0].approvedDigest,grants[0].previewDigest);
    assert.equal(receipts.length,1);assert.equal(receipts[0].feature,'seaside-m2-m3');
    assert.equal(receipts[0].approval,plan.approval);assert.equal(receipts[0].at,body.at);
    assert.ok(plan.facilities.length && plan.sights.length);
    assert.deepEqual(facilities.map(f=>f.id),plan.facilities.map(f=>f.id));
    assert.deepEqual(sights.map(s=>s.id),plan.sights.map(s=>s.id));
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await assert.rejects(run({apply:true,rollback:true}),/INCOMPATIBLE_TOWN_ROLLBACK/);
    await api.close();
    await assert.rejects(run({apply:true,rollback:true}),/INCOMPATIBLE_TOWN_ROLLBACK/);
    await snapshot('after',after.version,converted);
    // The same still-valid approval must be a no-op on the next boot.
    api=await service(host);assertWriterHeld();
    checkContinuity(await state(),after);
    assert.deepEqual(migrationState(),converted);
    console.log('0.5.6 seed → 0.6.5 → 0.6.17 · no implicit grant · approved tools v2 → v3 / body 1 → 2 · idempotent reopen · two isolated restores');
  }
  async function rehearseChatUpgrade(before) {
    const lib=join(target,'lib-v0617');
    const {service}=await currentService();
    const {previewChatUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r11-chat.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewChatUpgrade({db,projectId,worldInstanceId,authorizeTools:true}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.equal(plan.actors.length,1);
    assert.equal(plan.actors[0].personaId,'sea');
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--chat','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(stage.catalog,'ema-tools/4');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    assert.ok(Array.isArray(after.chatThreads) && after.chatThreads.length>=2);
    const {toolCatalogDigest}=await import(join(lib,'engine/tool-catalog.mjs'));
    const actor=inspect(folder,db=>db.prepare('SELECT permissionVersion,runtimeGeneration,toolCatalogVersion,toolCatalogDigest,tools FROM people WHERE personaId=?').get('sea'));
    assert.equal(actor.toolCatalogVersion,'ema-tools/4');
    assert.equal(actor.toolCatalogDigest,toolCatalogDigest('persona','ema-tools/4'));
    assert.ok(JSON.parse(actor.tools).includes('focus'));
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    assert.equal(inspect(folder,db=>db.prepare('SELECT count(*) n FROM chat_thread_state').get().n)>=2,true);
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    // Reopen idempotently with same still-valid approval
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --chat · ema-tools/3 → ema-tools/4 · chat_thread_state · idempotent reopen');
  }
  async function rehearseMemoryUpgrade(before) {
    const lib=join(target,'lib-v0617');
    const {service}=await currentService();
    const {previewMemoryUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r12-memory.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewMemoryUpgrade({db,projectId,worldInstanceId,authorizeTools:true}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.equal(plan.actors.length,1);
    assert.equal(plan.actors[0].personaId,'sea');
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--memory','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(stage.catalog,'ema-tools/5');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    const {toolCatalogDigest}=await import(join(lib,'engine/tool-catalog.mjs'));
    const actor=inspect(folder,db=>db.prepare('SELECT permissionVersion,runtimeGeneration,toolCatalogVersion,toolCatalogDigest,tools FROM people WHERE personaId=?').get('sea'));
    assert.equal(actor.toolCatalogVersion,'ema-tools/5');
    assert.equal(actor.toolCatalogDigest,toolCatalogDigest('persona','ema-tools/5'));
    assert.ok(JSON.parse(actor.tools).includes('remember'));
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --memory · ema-tools/4 → ema-tools/5 · remember · idempotent reopen');
  }
  async function rehearseLivingUpgrade(before) {
    const lib=join(target,'lib-v0617');
    const {service}=await currentService();
    const {previewLivingUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const {default:world}=await import(join(lib,'seaside.json'),{with:{type:'json'}});
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r13-living.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewLivingUpgrade({db,projectId,worldInstanceId,world}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.ok(plan.facilities.some(f=>f.id==='attic-bed-1') && plan.facilities.some(f=>f.id==='attic-bed-3'));
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--living','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    assert.equal(inspect(folder,db=>db.prepare("SELECT count(*) n FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE e.placeId='bedroom' AND ef.template='bed'").get().n),3);
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --living · seaside-r13-living · 3 beds/lamp/desk/cookware/shelf/noteboard · idempotent reopen');
  }
  async function rehearseEntitiesUpgrade(before) {
    const lib=join(target,'lib-v0617');
    const {service}=await currentService();
    const {previewEntitiesUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const {default:world}=await import(join(lib,'seaside.json'),{with:{type:'json'}});
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r13-entities.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewEntitiesUpgrade({db,projectId,worldInstanceId,world}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.ok(plan.entities.length>=24);
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--entities','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(stage.catalog,'ema-tools/5');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    assert.equal(inspect(folder,db=>db.prepare("SELECT acceptTags FROM entity_containers WHERE entityId='study-shelf'").get().acceptTags),'["book"]');
    assert.equal(inspect(folder,db=>db.prepare('PRAGMA foreign_key_check').get()),undefined);
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --entities · seaside-r13-entities · world_entities + traits · idempotent reopen');
  }
  async function rehearseEcologyUpgrade(before) {
    const lib=join(target,'lib-v0617');
    const {service}=await currentService();
    const {previewEcologyUpgrade,applyEcologyUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const {openStore}=await import(join(lib,'engine/store.mjs'));
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r13-ecology.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewEcologyUpgrade({db,projectId,worldInstanceId}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.ok(plan.places.length>=6 && plan.sources.length>=2);
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--ecology','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(stage.catalog,'ema-tools/5');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    await withMaintenance(folder,()=>{
      const store=openStore({file:join(folder,'town.sqlite'),projectId,worldInstanceId});
      try {
        store.tx(db=>applyEcologyUpgrade({db,projectId,worldInstanceId,approval:plan.approval}));
      } finally {store.close();}
    });
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    assert.equal(after.world.environment?.enabled,true);
    assert.equal(inspect(folder,db=>db.prepare("SELECT sheltered FROM world_place_environment WHERE placeId='terrace'").get().sheltered),0);
    assert.equal(inspect(folder,db=>db.prepare("SELECT sheltered FROM world_place_environment WHERE placeId='study'").get().sheltered),1);
    assert.equal(inspect(folder,db=>db.prepare("SELECT allowSpawn FROM world_sources WHERE sourceId='seaside-beach-tide'").get().allowSpawn),1);
    assert.equal(inspect(folder,db=>db.prepare('PRAGMA foreign_key_check').get()),undefined);
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --ecology · seaside-r13-ecology · solar/weather/wetness/world_sources · idempotent reopen');
  }
  async function rehearseCraftUpgrade(before) {
    const lib=join(target,'lib-v0617');
    const {service}=await currentService();
    const {previewCraftUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const {toolCatalogDigest}=await import(join(lib,'engine/tool-catalog.mjs'));
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r13-craft.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewCraftUpgrade({db,projectId,worldInstanceId}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.equal(plan.actors.length,1);
    assert.equal(plan.actors[0].personaId,'sea');
    assert.ok(plan.items.some(i=>i.id==='cookbook'));
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--craft','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(stage.catalog,'ema-tools/6');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    const actor=inspect(folder,db=>db.prepare('SELECT permissionVersion,runtimeGeneration,toolCatalogVersion,toolCatalogDigest,tools FROM people WHERE personaId=?').get('sea'));
    assert.equal(actor.toolCatalogVersion,'ema-tools/6');
    assert.equal(actor.toolCatalogDigest,toolCatalogDigest('persona','ema-tools/6'));
    assert.equal(inspect(folder,db=>db.prepare("SELECT defId FROM world_entities WHERE id='cookbook'").get()?.defId),'book.seaside_cookbook');
    assert.equal(inspect(folder,db=>db.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='kitchen-stove'").get()?.affordances),'["cook","discard"]');
    assert.equal(inspect(folder,db=>db.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='tea-kettle'").get()?.affordances),'["brew","discard"]');
    assert.equal(inspect(folder,db=>db.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='study-shelf'").get()?.affordances),'["leave_note"]');
    assert.equal(inspect(folder,db=>db.prepare("SELECT affordances FROM entity_fixtures WHERE entityId='square-board'").get()?.affordances),'["post_note"]');
    assert.equal(inspect(folder,db=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='world_notes'").get()),true);
    assert.equal(inspect(folder,db=>db.prepare("SELECT stage FROM world_plant_states WHERE itemId='plant'").get()?.stage),'seedling');
    assert.equal(inspect(folder,db=>db.prepare('PRAGMA foreign_key_check').get()),undefined);
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --craft · ema-tools/5 → ema-tools/6 · cookbook/ingredients/world_notes/plant · idempotent reopen');
  }
  async function rehearseCulinaryUpgrade(before) {
    const {service}=await currentService();
    const lib=join(target,'lib-v0617');
    const {previewCulinaryUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const {toolCatalogDigest}=await import(join(lib,'engine/tool-catalog.mjs'));
    const {SEASIDE_COOKBOOK_PAGES}=await import(join(lib,'engine/craft-recipes.mjs'));
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r14-culinary.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewCulinaryUpgrade({db,projectId,worldInstanceId}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.equal(plan.actors.length,1);
    assert.equal(plan.actors[0].personaId,'sea');
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--culinary','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(stage.catalog,'ema-tools/7');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    const actor=inspect(folder,db=>db.prepare('SELECT permissionVersion,runtimeGeneration,toolCatalogVersion,toolCatalogDigest,tools FROM people WHERE personaId=?').get('sea'));
    assert.equal(actor.toolCatalogVersion,'ema-tools/7');
    assert.equal(actor.toolCatalogDigest,toolCatalogDigest('persona','ema-tools/7'));
    assert.equal(inspect(folder,db=>db.prepare("SELECT count(*) n FROM mat_pages WHERE itemId='cookbook' AND contentRevision=(SELECT contentRevision FROM entity_readables WHERE entityId='cookbook')").get()?.n),SEASIDE_COOKBOOK_PAGES.length);
    assert.equal(inspect(folder,db=>db.prepare('PRAGMA foreign_key_check').get()),undefined);
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --culinary · ema-tools/6 → ema-tools/7 · 5-slot cookware & 15-page cookbook · idempotent reopen');
  }
  async function rehearsePerceptionUpgrade(before) {
    const {service}=await currentService();
    const lib=join(target,'lib-v0617');
    const {previewPerceptionUpgrade}=await import(join(lib,'engine/town-upgrade.mjs'));
    const {toolCatalogDigest}=await import(join(lib,'engine/tool-catalog.mjs'));
    const worldInstanceId='seaside-town-1',request=join(folder,'seaside-r15-perception.json');
    assertWriterHeld();
    const preview=()=>inspect(folder,db=>previewPerceptionUpgrade({db,projectId,worldInstanceId}));
    const plan=preview();
    assert.equal(plan.status,'ready');
    assert.equal(plan.actors.length,1);
    assert.equal(plan.actors[0].personaId,'sea');
    await api.close();
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--perception','--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');
    assert.equal(stage.catalog,'ema-tools/8');
    assert.equal(existsSync(request),true);
    verifyNewBackups(1,before.version);
    api=await service(host);assertWriterHeld();
    const after=await state();
    checkContinuity(after,{...before,version:after.version});
    assert.equal(after.fault,false);
    const actor=inspect(folder,db=>db.prepare('SELECT permissionVersion,runtimeGeneration,toolCatalogVersion,toolCatalogDigest,tools FROM people WHERE personaId=?').get('sea'));
    assert.equal(actor.toolCatalogVersion,'ema-tools/8');
    assert.equal(actor.toolCatalogDigest,toolCatalogDigest('persona','ema-tools/8'));
    assert.equal(inspect(folder,db=>db.prepare('PRAGMA foreign_key_check').get()),undefined);
    assert.deepEqual(preview(),{status:'applied',approval:plan.approval});
    await api.close();
    await withMaintenance(folder,()=>{});
    verifyNewBackups(1,after.version);
    api=await service(host);assertWriterHeld();
    assert.equal((await state()).version,after.version);
    console.log('0.6.17 online --perception · ema-tools/7 → ema-tools/8 · perception Layer 2 & dialogue protection · idempotent reopen');
  }
  async function post(op,version,fields) {
    const res=await api.handle({method:'POST',path:'/town/'+op,headers:{'content-type':'application/json',...await scopeHeaders()},
      body:{requestId:randomUUID(),version,...fields}});
    assert.equal(res.status,200);return res.body;
  }
  async function installPredecessor() {
    // Offline fixture setup only. Move just the temporary code tree, keeping
    // the same archive. Verify the SDK receipt before loading 0511's graph.
    renameSync(target,resolve('seed-code-056'));
    const predecessor=sdk.readLibraryPackage(previous);
    assert.equal(predecessor.version,'0.6.5');
    assert.equal(predecessor.workbenches[0].version,'2026.12.21.6');
    await sdk.installPluginWorkbenches(root,projectId,agentId,predecessor);
    const handoff=await run();
    assert.equal(handoff.action,'upgrade');assert.equal(handoff.from,'0.6.5');assert.equal(handoff.to,'0.6.17');
  }
  // Separate HOME per case. Preserve the actual 0.6.5 native tool receipts
  // through predecessor registration, the operator CLI and managed release.
  async function soloCase(drift) {
    // A fresh 0511 role already has rule 2. Create a rule 1 role on 056 first.
    const plugin=sdk.readLibraryPackage(seed);
    await sdk.installPluginWorkbenches(root,projectId,agentId,plugin);
    assert.equal((await run()).from,'0.5.6');
    let ms=Date.now()-1810000;
    const start=ms;
    const seedLib=join(target,'lib-v056');
    const {openTown:openSeed}=await import(join(seedLib,'engine/town.mjs'));
    const {localArchive:seedArchive}=await import(join(seedLib,'local.mjs'));
    const worldInstanceId='seaside-town-1';
    const unlock=acquireWriter(folder);
    api=openSeed({...seedArchive(),projectId,worldInstanceId,sdk,automatic:false,clock:()=>ms,
      world:(await import(join(seedLib,'seaside.json'),{with:{type:'json'}})).default,
      card:(await import(join(seedLib,'atori.json'),{with:{type:'json'}})).default});
    const room=(await post('create',0,{id:'solo',name:'海',address:'朋友',profile:'海边读书',training:'',avatar:''})).people[0].session;
    await api.close();unlock();
    await installPredecessor();
    const lib=join(target,'lib-v065');
    const {openTown}=await import(join(lib,'engine/town.mjs'));
    const {localArchive}=await import(join(lib,'local.mjs'));
    const {default:world}=await import(join(lib,'seaside.json'),{with:{type:'json'}});
    const {default:card}=await import(join(lib,'atori.json'),{with:{type:'json'}});
    const {previewM2M3Upgrade}=await import(join(bundle,'workbenches/ema-friends/lib-v0617/engine/town-upgrade.mjs'));
    const lock=acquireWriter(folder);
    const queue=['solo-a','solo-b',null];
    api=openTown({...localArchive(),projectId,worldInstanceId,world,card,sdk,automatic:false,clock:()=>ms,
      async generate({wire,permit}) {
        assert.equal(permit(Buffer.byteLength(wire)),true);
        assert.ok(queue.length);const text=queue.shift();
        return {value:[text?sdk.toolCall({name:'rememberIntent',toolCallId:randomUUID(),arguments:JSON.stringify({operation:'create',text})}):
          sdk.assistantText(drift && ms>start+1800000?'done':'')],inputUnits:1000,outputUnits:52};
      }});
    ms+=1800000;assert.equal(await api.pulse(),'silent');
    const cutover=inspect(folder,db=>db.prepare('SELECT tick FROM world_clock').get().tick);
    const plan=inspect(folder,db=>previewM2M3Upgrade({db,projectId,worldInstanceId,world,authorizeTools:true,cutover}));
    assert.equal(plan.intentions.length,2);
    const stage=JSON.parse(execFileSync(process.execPath,['--import',offline,join(repo,'scripts/upgrade-friends.mjs'),'--m2-m3','--cutover',String(cutover),'--stage',plan.approval],{encoding:'utf8'}));
    assert.equal(stage.status,'staged');assert.equal(stage.soloIntentions,2);
    if (drift) {
      ms+=6000;queue.push('private',null);
      await post('message',(await state()).version,{room,text:'test',mention:null});
      assert.equal(await api.pulse(false),'completed');
    }
    const rows=()=>inspect(folder,db=>db.prepare('SELECT * FROM intentions JOIN intent_scope USING(intentId) ORDER BY intentId').all().map(r=>({...r})));
    const before=rows(),attempts=()=>inspect(folder,db=>db.prepare('SELECT count(*) n FROM gate_attempt').get().n),count=attempts();
    assert.equal(before.length,drift?3:2);
    // A single town with personal records cannot be registered by booting
    // 0.6.17. First let the pinned pre-M6 host claim the old identity. All
    // installation paths in this scenario are inside this disposable HOME.
    await assert.rejects(run({apply:true}),/MEMORY_MIGRATION_REQUIRED/);
    assert.deepEqual(rows(),before);assert.equal(attempts(),count);
    await api.close();lock();
    assert(!existsSync(join(folder,'universe.sqlite')));
    renameSync(target,resolve('seed-code-065'));
    const predecessor=sdk.readLibraryPackage(join(repo,'dist/ema-friends-kTc7a2/package'));
    assert.equal(predecessor.version,'0.6.13');
    await sdk.installPluginWorkbenches(root,projectId,agentId,predecessor);
    api=await (await import(join(target,'lib-v0613/service.mjs'))).service(host);
    assertWriterHeld();assert.equal((await state()).fault,false);
    await api.close();
    mkdirSync(join(target,'.build'));
    writeFileSync(join(target,'.build/status.json'),JSON.stringify({ok:true,revision:'aaaaaaaaaaaa'}),{flag:'wx'});
    const migrate=(args=[],env={})=>JSON.parse(execFileSync(process.execPath,['--import',offline,
      join(repo,'scripts/migrate-friends.mjs'),...args],{encoding:'utf8',env:{...process.env,...env}}));
    const preview=migrate();assert.equal(preview.ready,true);assert.equal(preview.dryRun,true);
    const approved=migrate(['--apply','--host-stopped',preview.digest],{EMA_MEMORY_APPROVAL:preview.digest});
    assert.equal(approved.status,'ACTIVE');assert.equal(approved.digest,preview.digest);
    assert.equal(migrate().status,'ACTIVE');
    assert.equal((await run()).requiresHostStopped,true);
    assert.equal((await run({apply:true,stopped:true})).from,'0.6.13');
    const {service}=await currentService();api=await service(host);
    for (let i=0;i<2;i++) {
      assertWriterHeld();assert.equal((await state()).fault,false);
      assert.deepEqual(rows(),before.map(r=>({...r,permissionVersion:r.permissionVersion+(drift?0:1)})));
      assert.equal(attempts(),count);
      assert.equal(inspect(folder,db=>db.prepare('SELECT rule FROM mat_bodies').get().rule),drift?1:2);
      assert.equal(inspect(folder,db=>db.prepare('SELECT count(*) n FROM tool_migrations').get().n),drift?0:1);
      await api.close();if (!i) api=await service(host);
    }
    console.log('two solo intentions → 0.6.13 → 0.6.17 approved migration ·',drift?'private drift: original grants preserved':'approved once','· reopen · no extra attempts');
  }
  if (process.argv[2]==='legacy-069') await upgradeLegacy069({repo,bundle,folder,projectId,sdk,acquireWriter,DatabaseSync});
  else if (soloProbe) await soloCase(process.argv[2]==='solo-drift');
  else   try {
    if (online || legacy) {
      const plugin=sdk.readLibraryPackage(online?seed:solo);
      assert.equal(plugin.version,online?'0.5.6':'0.2.0');
      if (online) assert.equal(plugin.workbenches[0].version,'2026.12.19.8');
      await sdk.installPluginWorkbenches(root,projectId,agentId,plugin);
    }
    const plan=await run();assert.equal(plan.action,online || legacy?'upgrade':'install');
    assert.equal(plan.to,'0.6.17');
    if (online) {
      // New 0511 roles already have catalog 3 / rule 2. Create the legacy role
      // using the verified 056 service, not by editing a database or a package.
      assert.equal(plan.from,'0.5.6');
      api=await (await import(join(target,'lib-v056/service.mjs'))).service(host);
    } else {
      if (legacy) await import(join(target,'lib/service.mjs'));
      await run({apply:true});
      api=await (await currentService()).service(host);
    }
    assertWriterHeld();
    if (!online) {
      assert.deepEqual((await state()).worlds,[]);
      await post('world/create','1.0.0',{presetId:'preset.seaside'});
      assert.equal(existsSync(join(folder,'town.sqlite')),false);
    }
    const initial=await state();assert.deepEqual(initial.people,[]);
    const created=await post('create',initial.version,{id:'sea',name:'小海',address:'朋友',profile:'海边读书',training:'',avatar:''});
    const settings={thinking:created.people[0].settings.thinking,sharing:false,...defaults};
    await post('settings',created.version,{id:'sea',...settings});
    const before=await state();
    assert.deepEqual(before.people.map(p=>p.id),['sea']);
    assert.deepEqual(before.people[0].settings,settings);
    let expected=before,legacyState;
    if (online) {
      const seeded=migrationState();
      assert.equal(seeded.actor.toolCatalogVersion,'ema-tools/2');
      assert.equal(seeded.body.rule,1);
      await api.close();
      acquireWriter(folder)();
      await installPredecessor();
      api=await (await oldService()).service(host);
      assertWriterHeld();
      checkContinuity(await state(),before,true);
      assert.deepEqual(migrationState(),seeded);
      // Make the last settings change on 0511 and keep its writer through the exchange.
      const life={...settings,chatModel:flash,lifeModel:pro};
      const first=await post('settings',before.version,{id:'sea',...life});
      const policy={budget:0.25,limit:0,leisure:0,monthlyLimit:1200,enabled:false,hardBudget:true,
        monthlyBudget:25,monthlyLeisure:0,sharedBudget:null,sharedLimit:null,rate:7.25,taskBudget:1};
      const original=first;
      assert.deepEqual(original.people[0].settings,life);
      legacyState=migrationState();
      assert.equal(legacyState.actor.toolCatalogVersion,'ema-tools/2');
      assert.equal(legacyState.body.rule,1);
      assert.equal(JSON.parse(legacyState.actor.tools).includes('focus'),false);
      assert.deepEqual(legacyState.grants,[]);assert.deepEqual(legacyState.receipts,[]);
      await switchOnline(original.version);
      assert.deepEqual(migrationState(),legacyState);
      assert.deepEqual(inspect(folder,db=>db.prepare("SELECT e.id,ef.source FROM world_entities e JOIN entity_fixtures ef ON ef.entityId=e.id WHERE ef.source='built_in' ORDER BY e.id").all().map(r=>r.id)),['square-lamp','town-bulletin']);
      const upgraded=await state();
      checkContinuity(upgraded,original);
      assert.ok(original.world.items.some(i=>i.kind==='vessel' && i.portions===2));
      assert.ok(upgraded.world.items.some(i=>i.kind==='vessel' && i.portions===2));
      assert.equal(upgraded.world.items.filter(i=>i.kind==='storage').length,1);
      assert.ok(original.world.items.every(i=>upgraded.world.items.some(j=>j.id===i.id)));
      const selected={chatModel:pro,lifeModel:flash};
      const configured={sharing:false,thinking:upgraded.models.find(m=>m.id===pro).thinking[0]};
      const second=await post('settings',upgraded.version,{id:'sea',...configured,...selected});
      // A still-open old UI cannot overwrite the stored model choices or reactivate caps.
      const saved=await post('settings',second.version,{id:'sea',budget:0.25,leisure:0,limit:0,...configured});
      assert.deepEqual(saved.people[0].settings,{...configured,...selected});
      const disabled=await api.handle({method:'POST',path:'/town/budget',headers:{'content-type':'application/json'},
        body:{id:'sea',requestId:randomUUID(),version:saved.version,...policy}});
      assert.equal(disabled.status,404);
      assert.equal((await state()).version,saved.version);
      const plan=await run({rollback:true});
      assert.equal(plan.to,'0.6.5');assert.equal(plan.rollbackBlocked,true);
      await assert.rejects(run({apply:true,rollback:true}),/INCOMPATIBLE_TOWN_ROLLBACK/);
      expected=await state();
      await api.close();
      await assert.rejects(run({apply:true,rollback:true}),/INCOMPATIBLE_TOWN_ROLLBACK/);
      api=await (await currentService()).service(host);
    } else {
      if (legacy) await assert.rejects(run({apply:true,rollback:true}),/WRITER_BUSY/);
      await api.close();
      if (legacy) {
        assert.equal((await run({rollback:true})).to,'0.2.0');
        await run({apply:true,rollback:true});
        assert.equal((await run()).from,'0.2.0');
        await run({apply:true});
      } else await withMaintenance(folder,()=>{});
      const {verifyUniverse,recoverUniverse}=await import('../src/town-archive.mjs');
      const batches=readdirSync(join(folder,'universe-backups','backups'));
      assert.ok(batches.length);
      for (const name of batches) {
        const batch=verifyUniverse({folder,projectId,name});assert.equal(batch.status,'verified');
        assert.equal(batch.members.length,1);
        const [m]=batch.members;
        const restored=recoverTown({...m,projectId,folder:join(folder,'worlds',m.worldInstanceId)});
        assert.equal(restored.version,before.version);assert.equal(restored.counts.town_people,1);assert.equal(restored.counts.gate_attempt,0);
        verified.add(name);
      }
      const spec={folder,projectId,name:batches.at(-1),target:resolve('isolated-universe')};
      assert.equal(recoverUniverse(spec).status,'ready');
      assert.equal(existsSync(spec.target),false);
      const copy=recoverUniverse({...spec,apply:true});
      assert.equal(copy.dispatch,'blocked');
      for (const path of ['universe.sqlite',join('worlds',copy.members[0].worldInstanceId,'town.sqlite')]) {
        const db=new DatabaseSync(join(spec.target,path),{readOnly:true});
        try {assert.equal(db.prepare('SELECT recovery_generation n FROM ema_store').get().n,2);} finally {db.close();}
      }
      console.log('M2 verified batch preview and isolated restore, dispatch blocked');
      api=await (await currentService()).service(host);
    }
    assert.equal((await run()).action,'verify');
    assertWriterHeld();
    const after=await state();
    if (online) checkContinuity(after,expected);
    else {
      // A new handle invalidates old view grants, never the persistent person.
      const identity=({growth,historyVersion,...person})=>person;
      assert.notEqual(after.people[0].historyVersion,expected.people[0].historyVersion);
      assert.deepEqual(after.people.map(identity),expected.people.map(identity));
      assert.notEqual(after.people[0].growth.authority,expected.people[0].growth.authority);
    }
    assert.equal(after.version,expected.version);assert.equal(after.people[0].usage.attempts,0);
    assert.equal(existsSync(join(folder,'solo.sqlite')),false);
    if (online) { await rehearseApproval(after,legacyState); await rehearseChatUpgrade(await state()); await rehearseMemoryUpgrade(await state()); await rehearseLivingUpgrade(await state()); await rehearseEntitiesUpgrade(await state()); await rehearseEcologyUpgrade(await state()); await rehearseCraftUpgrade(await state()); await rehearseCulinaryUpgrade(await state()); await rehearsePerceptionUpgrade(await state()); }
    const adminCode=randomUUID();
    const platforms=[{channel:'qq',appId:'1001234',appSecret:'fixture-hidden',privateIds:['peer_one'],shareTarget:'',sandbox:true},
      {channel:'bilibili',remember:false,browse:false}];
    const change=async options=>{
      const snapshot=await post('connection',(await state()).version,{id:'sea',adminCode,...options});
      assert.equal(snapshot.channelAdmin,'required');
      assert.equal(snapshot.people[0].channels.find(c=>c.channel===options.channel).configured,!options.remove);
      assert.ok(!JSON.stringify(snapshot).includes('fixture-hidden'));
    };
    for(const options of platforms) await change({...options,remove:false});
    await api.close();api=await (await currentService()).service(host);
    const loaded=await state();assert.equal(loaded.channelAdmin,'required');
    assert.ok(loaded.people[0].channels.every(c=>c.configured && !c.connected));
    for(const {channel} of platforms) await change({channel,remove:true});
    assert.equal((await state()).people[0].usage.attempts,0);
    const scenario=online?'0.6.5 online → 0.6.17 · incompatible rollback blocked · reopen':legacy?'0.2.0 → 0.6.17 → 0.2.0 → 0.6.17':'0.6.17 install + reopen';
    await api.close();
    acquireWriter(folder)();
    console.log(scenario,'· single writer · same role and settings · zero attempts · verified backups',verified.size);
    if (online && existsSync(join(repo,'dist/ema-friends-rqflfz/package'))) await rehearseHold(sdk,target);
  } finally {await api?.close();}
}

// Use the two verified package engines on a separate fixture. Only the old gate
// creates the disputed charge. Never edit an attempt or touch the service DB.
async function rehearseHold(sdk,target) {
  const {DatabaseSync}=await import('node:sqlite');
  const oldLib=join(repo,'dist/ema-friends-rqflfz/package/workbenches/ema-friends/lib-v050');
  const {openTown:openOld}=await import(join(oldLib,'engine/town.mjs'));
  const {default:card}=await import(join(oldLib,'atori.json'),{with:{type:'json'}});
  const {default:world}=await import(join(oldLib,'seaside.json'),{with:{type:'json'}});
  const file=resolve('hold.sqlite'),amount=1.588224;
  assert.equal(existsSync(file),false);
  const route={id:'fixture/chat',provider:'fixture',modelId:'chat',thinking:['high'],
    contextWindow:1000000,inputPrice:1580032,outputPrice:4000000};
  let ms=Date.UTC(2026,10,7),calls=0;
  const args={sdk,file,projectId:'demo',card,world,models:[route],automatic:false,clock:()=>ms,authorized:()=>true,
    async generate({model,wire,permit}) {
      calls++;
      assert.equal(model.id,route.id);
      assert.equal(permit(Buffer.byteLength(wire)),true);
      if (calls===1) throw Error('fixture transport lost after permit');
      assert.equal(calls,2);
      return {value:[sdk.assistantText('收到啦。')],inputUnits:1000,outputUnits:52};
    }};
  let town=openOld(args),session;
  async function call(op,body) {
    const res=await town.handle({method:body?'POST':'GET',path:'/town/'+op,headers:{'content-type':'application/json'},body});
    assert.equal(res.status,200,op+' '+(res.body?.error??''));return res.body;
  }
  const send=async(op,fields)=>call(op,{requestId:randomUUID(),version:(await call('state')).version,...fields});
  function disputed() {
    const db=new DatabaseSync(file,{readOnly:true});
    try {
      return db.prepare(`SELECT g.seq,g.id,g.task,g.root,g.persona,g.world,g.binding,g.request_key,g.digest,g.kind,g.round,g.ordinal,g.opened,g.bucket,g.deadline,g.input_units,g.output_cap,g.worst,g.state,g.output_units,g.actual,g.eligible,g.reason,h.bytes,h.submittedAt FROM gate_attempt g JOIN gate_handoff h USING(id)
        WHERE g.state='unknown'`).all();
    } finally {db.close();}
  }
  try {
    session=(await send('create',{id:'sea',name:'小海',address:'朋友',profile:'海边读书',training:'',avatar:''})).people[0].session;
    await send('budget',{id:'sea',enabled:true,hardBudget:true,rate:7.25,budget:1,leisure:5,limit:200,
      monthlyBudget:150,monthlyLeisure:5,monthlyLimit:3000,taskBudget:null,sharedBudget:20,sharedLimit:200});
    ms+=1801000;
    assert.equal(await town.pulse(),'NEEDS_ATTENTION');
    const old=await call('state');
    assert.equal(calls,1);assert.equal(old.unknown,1);assert.equal(old.shared.attempts,1);
    assert.equal(old.people[0].usage.leisure,amount);
  } finally {await town.close();}
  const hold=disputed();
  assert.equal(hold.length,1);assert.equal(hold[0].actual,null);
  assert.equal(hold[0].input_units,1000000);assert.equal(hold[0].worst,1588224);

  const {openTown}=await import(join(target,'lib-v0617/engine/town.mjs'));
  town=openTown(args);
  async function checkHold(attempts) {
    const snapshot=await call('state'),person=snapshot.people[0],usage=person.usage;
    assert.equal(snapshot.available,true);assert.equal(snapshot.unknown,1);
    assert.equal(snapshot.shared.pending,amount);assert.equal(snapshot.shared.attempts,attempts);
    assert.equal(person.session,session);assert.equal(snapshot.budgetMode,'observe');assert.equal('budget' in person.settings,false);
    assert.equal(usage.unknown,1);assert.equal(usage.pending,amount);
    assert.equal(usage.leisure,amount);assert.equal(usage.monthReserved,amount);
    assert.equal(calls,attempts);assert.deepEqual(disputed(),hold);
    return snapshot;
  }
  try {
    await town.pulse();
    await checkHold(1);
    await send('message',{room:session,text:'新的来信',mention:null});
    assert.equal(await town.pulse(),'completed');
    await town.pulse();
    const after=await checkHold(2),{usage}=after.people[0];
    assert.equal(after.messages.at(-1).text,'收到啦。');
    assert.equal(usage.quotes.base.denied,false);assert.ok(usage.quotes.base.amount<1);
    assert.deepEqual(usage.ledger.map(({kind,state,cost})=>[kind,state,cost]),
      [['base','settled',0.001789],['leisure','unknown',amount]]);
  } finally {await town.close();}
  console.log('0.5.0 → 0.6.5 · hold.sqlite · $1.588224 unchanged · independent chat settled · two simulated attempts, no replay');
}

// Exercise the shipped 0.6.9 writer on synthetic data, then load the candidate
// from its actual package twice. No credentials or external services involved.
async function upgradeLegacy069({repo,bundle,folder,projectId,sdk,acquireWriter,DatabaseSync}) {
  const old=join(repo,'dist/ema-friends-v13Kly/package/workbenches/ema-friends/lib-v069');
  const {openTown}=await import(join(old,'engine/town.mjs'));
  const {openUniverse}=await import(join(bundle,'workbenches/ema-friends/lib-v0617/engine/universe.mjs'));
  const card=(await import(join(old,'atori.json'),{with:{type:'json'}})).default;
  const world=(await import(join(old,'seaside.json'),{with:{type:'json'}})).default;
  const file=join(folder,'town.sqlite'),clock=()=>Date.UTC(2026,10,7);
  const headers={'content-type':'application/json'};
  let calls=0;
  const options={sdk,card,world,async generate({permit,wire}) {
    assert.ok(permit(Buffer.byteLength(wire)));
    if (++calls===2) throw Error('simulated loss after handoff');
    return {inputUnits:1000,outputUnits:12,value:[sdk.assistantText('收到')]};
  }};
  const unlock=acquireWriter(folder);
  try {
    const town=openTown({...options,file,projectId,automatic:false,clock,authorized:()=>true});
    try {
      let version=0;
      const send=async(op,fields)=>{
        const response=await town.handle({method:'POST',path:'/town/'+op,headers,body:{version,requestId:randomUUID(),...fields}});
        assert.equal(response.status,200);version=response.body.version;return response.body;
      };
      const birth=await send('create',{id:'sea',name:'海',profile:'爱看书',address:'朋友',training:'',avatar:''});
      for (const text of ['你好','在读什么？']) {
        version=(await town.handle({method:'GET',path:'/town/state'})).body.version;
        await send('message',{room:birth.people[0].session,text,mention:null});await town.pulse(false);
      }
    } finally {await town.close();}
  } finally {unlock();}
  const snapshot=()=>{
    const db=new DatabaseSync(file,{readOnly:true});
    try {return Object.fromEntries(['people','town_people','town_sessions','town_messages','gate_attempt','town_budget_shared',
      'town_model_preferences','town_channel_links','world_actors','cognition_history','persona_cognitions','relationship_evidence']
      .map(table=>[table,db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));} finally {db.close();}
  };
  const original=snapshot();assert.equal(calls,2);
  // R17-09: an upgraded town has no pre-existing early-wake candidate.
  // Compare every old field and require the sole additive column to be null.
  for (const person of original.town_people) {
    assert.equal(Object.hasOwn(person,'wakeIdleAt'),false);
    person.wakeIdleAt=null;
  }
  const [settled,unknown]=original.gate_attempt;
  assert.equal(settled.state,'settled');assert.equal(unknown.state,'unknown');
  let identity;
  for (let i=0;i<2;i++) {
    const host=await openUniverse({folder,projectId,automatic:false,clock,options});
    try {
      const {body}=await host.handle({method:'GET',path:'/town/worlds'});
      assert.equal(body.worlds.length,1);assert.equal(body.worlds[0].worldInstanceId,'seaside-town-1');
      assert.equal(body.budget.ledgerIssue,undefined);assert.equal(body.attention,0);
      assert.equal(body.budget.spent,settled.actual/1e6);assert.equal(body.budget.pending,unknown.worst/1e6);
      assert.equal(body.budget.review,false);assert.equal(body.budget.dayCap,null);
      const db=new DatabaseSync(join(folder,'universe.sqlite'),{readOnly:true});
      try {
        const rows=db.prepare('SELECT * FROM soul_world_bindings').all();
        assert.equal(rows.length,1);identity??=rows;assert.deepEqual(rows,identity);
        assert.equal(db.prepare('SELECT count(*) n FROM universe_attempts').get().n,2);
      } finally {db.close();}
    } finally {await host.close();}
    assert.deepEqual(snapshot(),original);assert.equal(calls,2);
  }
  console.log('0.6.9 → 0.6.17 · root and same soul retained twice · 1 settled + 1 unknown · zero replays');
}
