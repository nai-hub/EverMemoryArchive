// I11, R18-13. The host drains the target world's in-flight work before apply.
// This writer owns the transaction (including its last, synchronous fence).
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { beforeCommit } from './store.mjs';
import { digest } from './runtime.mjs';
import { maxArchive, sha256 } from './world-pack-archive.mjs';
import { modRevision, publishModCatalog, worldPackOf } from './world-pack-context.mjs';
import { loadMod, resolveMods } from './mod-loader.mjs';
import { invalid } from './mod-archive.mjs';
import { mergeContent } from './mod-content.mjs';
import { ensureCraftJobs } from './object-rules.mjs';

// Lazy, transactional DDL: merely opening or previewing an old world writes nothing.
const schema = `CREATE TABLE IF NOT EXISTS world_mods(
  worldInstanceId TEXT NOT NULL, modId TEXT NOT NULL, version TEXT NOT NULL, digest TEXT NOT NULL UNIQUE,
  dependencies TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), revision INTEGER NOT NULL,
  stateVersion INTEGER NOT NULL DEFAULT 1, watermark INTEGER NOT NULL DEFAULT 0,
  archive BLOB NOT NULL, archiveHash TEXT NOT NULL, PRIMARY KEY(worldInstanceId,modId)) STRICT;
CREATE TABLE IF NOT EXISTS world_mod_receipts(
  worldInstanceId TEXT NOT NULL, subject TEXT NOT NULL, requestId TEXT NOT NULL, commandDigest TEXT NOT NULL,
  receiptId TEXT UNIQUE NOT NULL, revision INTEGER UNIQUE NOT NULL, lockDigest TEXT NOT NULL,
  PRIMARY KEY(worldInstanceId,subject,requestId)) STRICT;`;
const maxMods = 32;
const payloadSize = mod => mod.manifest.files.reduce((n, file) => n + file.size, 0);
const recovery = '停用不删除已有实例；请先取件并解除占用。恢复时重新选择原版本及摘要的完整依赖集。';
const fail = (code, message = code) => { throw Object.assign(Error(message), { code }); };
const valid = ok => { if (!ok) fail('MOD_INVALID'); };
const version = v => Number.isSafeInteger(v) && v >= 0;
const token = s => typeof s === 'string' && s.trim() && s.isWellFormed() && !s.includes('\0');
function checkBody(body, apply) {
  const keys = apply ? ['archives','requestId','revision','summary'] : ['archives'];
  valid(body && typeof body === 'object' && !Array.isArray(body) && Reflect.ownKeys(body).length === keys.length &&
    keys.every(k => Object.hasOwn(body, k)) && Array.isArray(body.archives) && body.archives.length <= maxMods);
  if (apply) valid(typeof body.requestId === 'string' && /^[\w-]{8,64}$/.test(body.requestId) && version(body.revision) &&
    typeof body.summary === 'string' && /^[a-f0-9]{64}$/.test(body.summary));
  let size = 0;
  for (const s of body.archives) valid(typeof s === 'string' && s.length && s.length % 4 === 0 &&
    (size += s.length) <= 4 * Math.ceil(maxArchive / 3) + maxMods * 4);
}
function checked(fn) {
  try { return fn(); }
  catch (error) {
    if (error.diagnostic) error.code = 'MOD_INVALID';
    throw error;
  }
}
const key = mod => ({ id: mod.manifest.id, version: mod.manifest.version, digest: mod.digest });
function lock(mod, all) {
  return { ...key(mod), requires: mod.manifest.requires.map(r => key(all.get(r.id))) };
}
function view(mod) {
  const {id} = mod.manifest;
  return { ...key(mod), requires: mod.manifest.requires,
    defs: mod.content.defs.map(d => `${id}.${d.defId}`), recipes: (mod.content.recipes ?? []).map(r => `${id}.${r.id}`) };
}

export function createModState({ store, worldInstanceId, authority, onCatalogChange }) {
  const { db } = store;
  const base = worldPackOf(db);
  if (!base || store.worldInstanceId !== worldInstanceId) fail('MOD_ATOMIC_REQUIRED');
  const exists = name => !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
  const repair = () => fail('MOD_REPAIR_REQUIRED', '内容锁或快照不一致，请恢复精确版本或一致备份');
  const installed = new Map();
  let active = [], revision = 0, lockDigest;
  let creationDigest;
  function locks(mods, all) {
    creationDigest ??= digest(base);
    return digest([worldInstanceId, creationDigest, mods.map(m => lock(m, all)),
      [...all.values()].map(m => m.digest).sort()]);
  }
  function reopen() {
    if (!exists('world_mods') && !exists('world_mod_receipts')) return;
    const last = db.prepare('SELECT worldInstanceId,revision,lockDigest FROM world_mod_receipts ORDER BY revision DESC LIMIT 1').get();
    if (last?.worldInstanceId !== worldInstanceId || !version(last.revision) || !last.revision) repair();
    revision = last.revision;
    const rows = db.prepare('SELECT * FROM world_mods LIMIT ?').iterate(maxMods + 1);
    const disabled = [], dependencies = new Map();
    let bytes = 0, expanded = 0;
    for (const row of rows) {
      if (installed.size >= maxMods || row.worldInstanceId !== worldInstanceId || row.stateVersion !== 1 || row.revision !== revision ||
          (bytes += row.archive.length) > maxArchive || sha256(row.archive) !== row.archiveHash) repair();
      const mod = loadMod(Buffer.from(row.archive));
      if ((expanded += payloadSize(mod)) > maxArchive || row.digest !== mod.digest || row.modId !== mod.manifest.id || row.version !== mod.manifest.version) repair();
      installed.set(row.modId, mod);
      dependencies.set(row.modId, row.dependencies);
      (row.enabled ? active : disabled).push(mod);
    }
    active = resolveMods(active);
    for (const [id, deps] of dependencies) if (deps !== JSON.stringify(lock(installed.get(id), installed).requires)) repair();
    lockDigest = locks(active, installed);
    if (last.lockDigest !== lockDigest) repair();
    const merged = mergeContent(base, active, disabled);
    publishModCatalog(db, { revision, ...merged });
  }
  try { reopen(); } catch { repair(); }

  // A preview is not a bearer capability. Reopening the store invalidates
  // outstanding confirmations but not authorized reads of durable receipts.
  const secret = randomBytes(32);
  function authorize(manage) {
    let a;
    try { a = authority?.(); } catch { fail('MOD_FORBIDDEN'); }
    if (!a || a.worldInstanceId !== worldInstanceId || !token(a.subject) || !token(a.scope) || !version(a.runGeneration) ||
        !(version(a.permissionVersion) || token(a.permissionVersion)) || a.canRead !== true ||
        typeof a.canManage !== 'boolean' || (manage && !a.canManage)) fail('MOD_FORBIDDEN');
    return { subject: a.subject, permissionVersion: a.permissionVersion, worldInstanceId, runGeneration: a.runGeneration,
      scope: a.scope, canManage: a.canManage, canRead: a.canRead };
  }
  function list() {
    authorize(false);
    return { worldInstanceId, revision, mods: [...installed.values()].map(m => ({ ...view(m), enabled: active.includes(m) })) };
  }
  function prepare(archives) {
    const buffers = new Map();
    let expanded = [...installed.values()].reduce((n, mod) => n + payloadSize(mod), 0);
    const mods = resolveMods(archives.map(s => {
      const bytes = Buffer.from(s, 'base64');
      valid(bytes.toString('base64') === s);
      const mod = loadMod(bytes);
      buffers.set(mod.digest, bytes);
      const prior = installed.get(mod.manifest.id);
      if (prior && prior.digest !== mod.digest) invalid('mod.json', 'version', '已锁定不同版本或摘要', '请选择原包；本版本不支持换版', mod.manifest.id);
      if (!prior && (expanded += payloadSize(mod)) > maxArchive) {
        invalid('mod.json', 'files', '解压后锁定集超限', '每档含停用包的全部载荷合计至多 16 MiB', mod.manifest.id);
      }
      return prior ?? mod;
    }));
    const disabled = [...installed.values()].filter(m => !mods.includes(m));
    const all = new Map([...installed, ...mods.map(m => [m.manifest.id, m])]);
    const added = mods.filter(m => !installed.has(m.manifest.id));
    const size = revision ? db.prepare('SELECT sum(length(archive)) AS n FROM world_mods').get().n : 0;
    if (all.size > maxMods || added.reduce((n, m) => n + buffers.get(m.digest).length, size) > maxArchive) {
      invalid('mod.json', 'files', '锁定集超限', '每档含停用包至多 32 个、总计 16 MiB');
    }
    const merged = mergeContent(base, mods, disabled);
    const removed = active.filter(m => !mods.includes(m));
    return { mods, all, added, removed, buffers, merged, next: locks(mods, all) };
  }
  function summary(auth, next) {
    return createHmac('sha256', secret).update(JSON.stringify(['content.set', auth, revision, next])).digest('hex');
  }
  function preview(body) {
    const auth = authorize(true);
    checkBody(body, false);
    const p = checked(() => prepare(body.archives));
    return { worldInstanceId, revision, summary: summary(auth, p.next), mods: p.mods.map(view),
      changes: { enable: p.mods.filter(m => !active.includes(m)).map(view), disable: p.removed.map(view) },
      actions: p.merged.actions, warnings: p.merged.warnings, recovery };
  }
  function busy(removed) {
    if (!removed.length) return false;
    const ids = new Set(removed.flatMap(m => view(m).defs));
    const recipes = new Set(removed.flatMap(m => view(m).recipes));
    if (exists('entity_craft_jobs') && db.prepare('SELECT recipeId FROM entity_craft_jobs').all().some(row => recipes.has(row.recipeId))) return true;
    if (!exists('entity_occupancy')) return false;
    return db.prepare(`SELECT e.defId FROM world_entities e JOIN entity_occupancy o ON o.entityId=e.id
      UNION SELECT e.defId FROM world_entities e JOIN entity_transient_occupancy o ON o.entityId=e.id WHERE o.untilMs>?`)
      .all(store.now()).some(row => ids.has(row.defId));
  }
  function checkRequest(body) {
    const auth = authorize(false);
    checkBody(body, true);
    const { requestId, archives } = body;
    const command = digest(body);
    const receipt = () => exists('world_mod_receipts') && db.prepare(`SELECT revision,receiptId,commandDigest FROM world_mod_receipts
      WHERE worldInstanceId=? AND subject=? AND requestId=?`).get(worldInstanceId, auth.subject, requestId);
    const old = receipt();
    if (old) {
      if (old.commandDigest !== command) fail('MOD_CONFLICT');
      return { replay: { worldInstanceId, requestId, revision: old.revision, receiptId: old.receiptId, replayed: true } };
    }
    if (!auth.canManage) fail('MOD_FORBIDDEN');
    if (db.isTransaction || typeof store.tx !== 'function') fail('MOD_ATOMIC_REQUIRED');
    if (body.revision !== revision) fail('MOD_STALE');
    return { auth, command, receipt, archives, requestId };
  }
  function apply(body) {
    const { replay, auth, command, receipt, archives, requestId } = checkRequest(body);
    if (replay) return replay;
    const p = checked(() => prepare(archives));
    if (summary(auth, p.next) !== body.summary) fail('MOD_STALE');
    const verify = () => {
      if (!db.isTransaction) fail('MOD_ATOMIC_REQUIRED');
      if (summary(authorize(true), p.next) !== body.summary || body.revision !== revision) fail('MOD_STALE');
      return true;
    };
    const after = revision + 1, receiptId = randomUUID();
    let fenced = false;
    store.tx(txDb => {
      if (txDb !== db || !db.isTransaction) fail('MOD_ATOMIC_REQUIRED');
      verify();
      try { beforeCommit(db, () => (fenced = verify())); } catch { fail('MOD_ATOMIC_REQUIRED'); }
      const head = exists('world_mod_receipts') && db.prepare('SELECT revision,lockDigest FROM world_mod_receipts ORDER BY revision DESC LIMIT 1').get();
      if ((head?.revision ?? 0) !== revision || head?.lockDigest !== lockDigest || modRevision(db) !== revision || receipt()) fail('MOD_STALE');
      if (busy(p.removed)) fail('MOD_BUSY', recovery);
      db.exec(schema);
      if (p.mods.some(m => m.content.recipes?.some(r => r.durationSec))) ensureCraftJobs(db);
      const insert = db.prepare(`INSERT INTO world_mods(worldInstanceId,modId,version,digest,dependencies,enabled,revision,archive,archiveHash)
        VALUES(?,?,?,?,?,1,?,?,?)`);
      for (const mod of p.added) {
        const bytes = p.buffers.get(mod.digest);
        insert.run(worldInstanceId, mod.manifest.id, mod.manifest.version, mod.digest,
          JSON.stringify(lock(mod, p.all).requires), after, bytes, sha256(bytes));
      }
      const update = db.prepare('UPDATE world_mods SET enabled=?,revision=? WHERE worldInstanceId=? AND modId=? AND digest=? AND revision=?');
      for (const [id, mod] of installed) {
        if (update.run(+p.mods.includes(mod), after, worldInstanceId, id, mod.digest, revision).changes !== 1) repair();
      }
      if (p.removed.length || p.mods.some(m => !active.includes(m))) onCatalogChange?.();
      db.prepare('INSERT INTO world_mod_receipts VALUES(?,?,?,?,?,?,?)').run(worldInstanceId, auth.subject, requestId, command, receiptId, after, p.next);
    });
    if (!fenced || db.isTransaction) fail('MOD_ATOMIC_REQUIRED');
    for (const mod of p.added) installed.set(mod.manifest.id, mod);
    active = p.mods;
    lockDigest = p.next;
    revision = after;
    publishModCatalog(db, { revision, ...p.merged });
    return { worldInstanceId, requestId, revision, receiptId, replayed: false };
  }
  return Object.freeze({ list, preview, replay: body => checkRequest(body).replay, apply });
}
