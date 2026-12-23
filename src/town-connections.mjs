import {randomUUID} from 'node:crypto';
import {closeSync,constants,fsyncSync,lstatSync,openSync,readdirSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {join,sep} from 'node:path';
import {digest,id} from './runtime.mjs';
import {privateDir} from './town-maintenance.mjs';
import {qqHost,qqPolicy,readHostFile} from './town-qq.mjs';

const fail=code=>{throw Error(code);};
const valid=ok=>{if (!ok) fail('INVALID_ARGUMENT');};
const channels=['qq','bilibili'];
const subject=value=>id(value) && value!=='.' && value!=='..';
const exact=(b,keys)=>b && Object.getPrototypeOf(b)===Object.prototype && Object.keys(b).length===keys.length && keys.every(k=>Object.hasOwn(b,k));
const managed=/^(qq|bilibili)-[a-f0-9]{64}\.json$/;
const versioned=/^(qq|bilibili)-[a-f0-9]{64}\.([a-f0-9]{32})\.[a-f0-9]{32}\.json$/;
const unsafe='私有配置不可用，请检查文件权限和内容';

// I11. The workbench writer lock serializes changes. Only view/configure go
// to openTown. Neither the route nor the town store receives a client or key.
export function hostConnections({folder,worldInstanceId,plugin,accounts=new Map(),legacy=false,qqAccess,now,fetchImpl,webSocketFactory}) {
  const records=new Map(),clients=new Map();
  const root=lstatSync(folder,{throwIfNoEntry:false});
  function checkRoot() {
    privateDir(folder);
    const st=lstatSync(folder);
    if (!root || process.platform!=='linux' || folder.split(sep).includes('.ema_dev') || (st.mode&0o7777)!==0o700 ||
        st.dev!==root.dev || st.ino!==root.ino || !id(worldInstanceId) || worldInstanceId==='qqbot') fail('NOT_AVAILABLE');
  }
  let gateway,closed=false,invalidQQ=false;
  const key=(who,ch)=>`${ch}-${digest([worldInstanceId,who])}.json`;
  const file=name=>join(folder,name);
  const exists=name=>!!lstatSync(file(name),{throwIfNoEntry:false});
  function install(name,ch,expected=name) {
    const entry=readHostFile(folder,worldInstanceId,name);
    const {config:c}=entry,who=c.personaId,k=key(who,ch);
    valid(subject(who) && (expected===k || name==='qq-host.json') && !records.has(k));
    if (ch==='qq') {
      qqPolicy(entry,worldInstanceId);
      valid(!accounts.has(c.appId));
      accounts.set(c.appId,k);
    } else {
      valid(exact(c,['schemaVersion','worldInstanceId','personaId','remember','browse']) && c.schemaVersion===1 &&
        c.worldInstanceId===worldInstanceId && typeof c.remember==='boolean' && typeof c.browse==='boolean');
    }
    records.set(k,{...entry,name});
  }
  let names=[],unavailable=false;
  try {checkRoot();names=readdirSync(folder);} catch {unavailable=true;}
  for (const name of names) {
    const ch=managed.exec(name)?.[1] ?? (legacy && name==='qq-host.json'?'qq':null);
    if (!ch || (ch==='qq' && qqAccess)) continue;
    try { install(name,ch); }
    catch {
      if (ch==='qq') invalidQQ=true;
      else records.set(name,{check:()=>fail('NOT_AVAILABLE')});
    }
  }
  // The private directory is owned by the service writer. A version becomes
  // authoritative only via its head in the same SQLite transaction as the
  // administrator verifier and I11 receipt. NULL permanently shadows legacy
  // files after removal, including a crash before unlink. No credential or
  // digest of a credential is written to this table.
  let db,namespace,pending,unknownAccount=false;
  const versionName=(slot,version)=>`${slot.slice(0,-5)}.${namespace}.${version}.json`;
  function syncRoot() {
    checkRoot();
    const fd=openSync(folder,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try {fsyncSync(fd);} finally {closeSync(fd);}
  }
  function discard(name,check) {
    // Reclamation is optional for correctness. Never follow, replace or
    // remove an unrecognized file. A failed cleanup is retried on bind.
    try {
      checkRoot();check?.();
      const st=lstatSync(file(name));
      if (!st.isFile() || st.uid!==process.getuid() || st.nlink!==1 || (st.mode&0o7777)!==0o600) return;
      unlinkSync(file(name));syncRoot();
    } catch { /* The pointer alone determines visibility. */ }
  }
  function forget(slot) {
    const r=records.get(slot);
    records.delete(slot);
    if (r?.config?.appId) {
      const {appId,personaId}=r.config;
      r.config.appSecret='';accounts.delete(appId);
      clients.get(personaId)?.close();clients.delete(personaId);
    }
    return r;
  }
  function restore(slot,ch,name) {
    try {install(name,ch,slot);return true;}
    catch {
      // Do not resurrect an old secret or disable unrelated bindings. While
      // an AppID is unknown, no new QQ account reservation is safe.
      records.set(slot,{check:()=>fail('NOT_AVAILABLE')});
      if (ch==='qq') unknownAccount=true;
      return false;
    }
  }
  function bind(database) {
    if (db===database || closed || unavailable) return;
    let locked=false;
    try {
      checkRoot();
      if (db || database.isTransaction) fail('CONFLICT');
      db=database;
      const store=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ema_store'").get() &&
        db.prepare('SELECT database_id,world_instance_id FROM ema_store WHERE singleton=1').get();
      valid(!store || store.world_instance_id===worldInstanceId);
      namespace=digest(['connections',worldInstanceId,store?.database_id]).slice(0,32);
      db.exec(`CREATE TABLE IF NOT EXISTS town_connection_heads(
        slot TEXT PRIMARY KEY, version TEXT CHECK(version IS NULL OR length(version)=32)) STRICT`);
      // Keep a concurrent writer from staging a new version during collection.
      db.exec('BEGIN IMMEDIATE');locked=true;
      const heads=db.prepare('SELECT slot,version FROM town_connection_heads').all();
      const live=new Set(),obsolete=[],damaged=new Set();
      // Release old account reservations first, even when an account was
      // transferred after an interrupted cleanup of its previous owner.
      for (const {slot,version} of heads) {
        valid(managed.test(slot) && (version===null || /^[a-f0-9]{32}$/.test(version)));
        if (version!==null) live.add(versionName(slot,version));
        const r=forget(slot);
        if (r?.name) obsolete.push({slot,r});
      }
      for (const {slot,version} of heads) {
        const ch=managed.exec(slot)[1];
        if (version===null || (ch==='qq' && qqAccess)) continue;
        if (!restore(slot,ch,versionName(slot,version))) damaged.add(slot);
      }
      for (const {slot,r} of obsolete) if (!damaged.has(slot)) discard(r.name,r.check);
      for (const name of readdirSync(folder)) {
        const match=versioned.exec(name);
        if (match?.[2]===namespace && !live.has(name) && !damaged.has(`${name.split('.')[0]}.json`)) discard(name);
      }
      db.exec('COMMIT');locked=false;
    } catch {
      unavailable=true;
      if (locked) try {db.exec('ROLLBACK');} catch { /* unavailable until reopen */ }
    }
  }
  function settle() {
    // Called after both COMMIT and ROLLBACK. No error here may turn a
    // committed command into an apparent failure or hide a rollback.
    if (closed || !pending) return;
    try {
      if (!db.isOpen || db.isTransaction) return;
      const {slot,ch,version,name}=pending;
      const head=db.prepare('SELECT version FROM town_connection_heads WHERE slot=?').get(slot);
      if (head?.version===version) {
        const old=forget(slot);
        const ready=!name || restore(slot,ch,name);
        if (ready && old) discard(old.name,old.check);
      } else if (name) discard(name);
      pending=undefined;
    } catch {unavailable=true;}
  }
  function stage(slot,ch,c,prior) {
    const version=c?randomUUID().replaceAll('-',''):null;
    const name=c?versionName(slot,version):null;
    if (c) {
      const bytes=Buffer.from(JSON.stringify(c));
      try {
        valid(bytes.length<=16384);
        // Exclusive creation. Even a partial write is outside the live set.
        writeFileSync(file(name),bytes,{mode:0o600,flag:'wx',flush:true});
        pending={slot,ch,version,name};
        readHostFile(folder,worldInstanceId,name).check();
        syncRoot();
      } finally {bytes.fill(0);}
    } else pending={slot,ch,version,name};
    prior?.check();
    const result=db.prepare(`INSERT INTO town_connection_heads(slot,version) VALUES(?,?)
      ON CONFLICT(slot) DO UPDATE SET version=excluded.version`).run(slot,version);
    if (result.changes!==1) fail('NOT_AVAILABLE');
  }
  function get(who,ch) {
    if (pending) settle();
    if (closed || unavailable || (ch==='qq' && invalidQQ)) fail('NOT_AVAILABLE');
    const r=records.get(key(who,ch));
    r?.check();
    return r;
  }
  function view(who,ch) {
    valid(subject(who) && channels.includes(ch));
    if (qqAccess && ch==='qq') return {};
    const result={configurable:true,configured:false};
    try {
      const c=get(who,ch)?.config;
      if (ch==='bilibili') return {...result,configured:!!c,remember:c?.remember??false,browse:c?.browse??false};
      return c ? {...result,configured:true,appId:c.appId,sandbox:c.sandbox,hasSecret:true,privateCount:c.sessions.length} : result;
    } catch {return {...result,issue:unsafe};}
  }
  function save(b) {
    const {id:who,channel:ch,remove}=b??{};
    valid(subject(who) && channels.includes(ch) && typeof remove==='boolean');
    if (ch==='qq' && (qqAccess || (unknownAccount && !remove))) fail('NOT_AVAILABLE');
    const fields=remove?[]:ch==='qq'?['appId','appSecret','sandbox','privateIds','shareTarget']:['remember','browse'];
    valid(exact(b,['id','channel','remove',...fields]));
    checkRoot();
    const k=key(who,ch),r=get(who,ch),old=r?.config,name=r?.name??k;
    if (!r && exists(name)) fail('CONFLICT');
    if (remove && !old) return;
    let c={schemaVersion:1,worldInstanceId,personaId:who};
    if (!remove && ch==='qq') {
      const {appId,appSecret,sandbox,privateIds,shareTarget}=b;
      valid(typeof appId==='string' && typeof appSecret==='string' && typeof sandbox==='boolean' &&
        Array.isArray(privateIds) && typeof shareTarget==='string' && privateIds.length<=32 &&
        privateIds.every(value=>typeof value==='string' && /^[a-zA-Z0-9_-]{1,118}$/.test(value)));
      // OpenIDs and credentials belong to one bot. Never carry them to a new app.
      const prior=appId===old?.appId ? old : undefined;
      const sessions=privateIds.length ? privateIds.map(openId=>({scope:'private',openId,audience:[openId]})) : prior?.sessions;
      c={...c,appId,appSecret:appSecret||prior?.appSecret,sandbox,sessions,ownerId:'owner',ownerAuthorized:true,
        exclusiveSender:true,dedicatedAccount:true,authorizationVersion:(old?.authorizationVersion??0)+1,
        proactiveDailyLimit:prior?.proactiveDailyLimit??4,...(shareTarget && {shareTarget})};
      try {qqPolicy({config:c},worldInstanceId);} catch {fail('INVALID_ARGUMENT');}
      if (accounts.has(appId) && accounts.get(appId)!==k) fail('CONFLICT');
    } else if (!remove) {
      valid(typeof b.remember==='boolean' && typeof b.browse==='boolean');
      c={...c,remember:b.remember,browse:b.browse};
    }
    if (db) return stage(k,ch,remove?null:c,r);
    if (remove) {r.check();unlinkSync(file(name));}
    else {
      const bytes=Buffer.from(JSON.stringify(c)),temp=file(`.${randomUUID()}.tmp`);
      valid(bytes.length<=16384);
      try {
        writeFileSync(temp,bytes,{mode:0o600,flag:'wx',flush:true});
        checkRoot();r?.check();
        if (!r && exists(name)) fail('CONFLICT');
        renameSync(temp,file(name));
      } finally {bytes.fill(0);try {unlinkSync(temp);} catch { /* renamed */ }}
    }
    forget(k);
    if (!remove) install(name,ch);
  }
  function configure(b) {
    let own=false;
    try {
      if (closed || unavailable) fail('NOT_AVAILABLE');
      if (pending) settle();
      if (pending) fail('CONFLICT');
      // Unbound fixtures and legacy hosts retain their direct file API.
      // Bound direct callers get an independent SQLite transaction.
      if (db && !db.isTransaction) {db.exec('BEGIN IMMEDIATE');own=true;}
      save(b);
      if (own) db.exec('COMMIT');
    } catch (e) {
      if (own && db.isTransaction) db.exec('ROLLBACK');
      fail(['CONFLICT','INVALID_ARGUMENT'].includes(e.message)?e.message:'NOT_AVAILABLE');
    } finally {if (own) settle();}
  }
  function current(who) {
    try {if (get(who,'qq')) return clients.get(who)?.access;}
    catch {clients.get(who)?.close();}
  }
  function control(ctx) {
    const who=ctx.personaId;
    if (ctx.action==='cancel' || ctx.action==='disconnect') {
      return clients.get(who)?.access.control(ctx)??{status:'DISCONNECTED'};
    }
    if (ctx.action==='connect' && gateway && !clients.has(who)) {
      const r=get(who,'qq');
      if (r) {
        const client=qqHost({plugin,folder,worldInstanceId,name:r.name,fetchImpl,webSocketFactory,now});
        r.check();
        if (!client.access) fail('NOT_AVAILABLE');
        client.attach({gateway});clients.set(who,client);
      }
    }
    return current(who)?.control(ctx)??{status:'EXPIRED'};
  }
  const access=qqAccess??Object.freeze({control,availableFor:who=>view(who,'qq').configured,
    binding:c=>current(c.personaId)?.binding(c),authorize:c=>current(c.personaId)?.authorize(c),
    audience:c=>current(c.personaId)?.audience(c)});
  return Object.freeze({connections:Object.freeze({bind,settle,view,configure}),access,
    attach(api){if (closed || gateway || typeof api.gateway!=='function') fail('NOT_AVAILABLE');gateway=api.gateway;},
    close(){closed=true;gateway=undefined;for (const client of clients.values()) client.close();
      for (const [slot,r] of records) if (r.config?.appSecret) {
        if (accounts.get(r.config.appId)===slot) accounts.delete(r.config.appId);
        r.config.appSecret='';
      }
      clients.clear();records.clear();}});
}
