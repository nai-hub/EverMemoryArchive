// Linux only. A trusted single-user host gets exactly one independent disk
// slot per subject and policy. Neither a request nor a renderer chooses a
// path, model policy, installation directory or recovery operation.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { digest } from './runtime.mjs';
import { DatabaseSync } from 'node:sqlite';
import { acquireWriter, exists, privateDir, privateFile } from './town-maintenance.mjs';

const project = 'ema-resident-lab', world = 'coast-fixture';
const check = (ok, reason = 'UNSAFE_SLOT') => { if (!ok) throw Error(reason); };
const main = 'resident.sqlite', marker = 'resident.id';

function inspect(root, folder, locked = false, live = false) {
  privateDir(root);
  privateDir(folder);
  const journal = join(folder, 'writer.lock-journal');
  if (!locked && exists(journal)) {
    privateFile(journal);
    throw Error('WRITER_BUSY');
  }
  const allowed = new Set([main, marker, 'writer.lock']);
  if (locked) allowed.add('writer.lock-journal');
  if (live) { allowed.add(main + '-wal'); allowed.add(main + '-shm'); }
  for (const entry of readdirSync(folder)) {
    const stat = privateFile(join(folder, entry));
    check(allowed.has(entry));
    if (entry === 'writer.lock') check(stat.size === 0);
    if (entry === marker) check(stat.size > 0 && stat.size <= 256);
  }
}

function verifyLab(db) {
  const meta = db.prepare(`SELECT database_id id FROM ema_store WHERE singleton=1
    AND project_id=? AND world_instance_id=? AND recovery_generation=1`).get(project, world);
  check(meta?.id && db.prepare(`SELECT 1 FROM world_seed WHERE singleton=1
    AND (SELECT count(*) FROM world_places)=6 AND (SELECT count(*) FROM world_places
      WHERE id IN ('home','terrace','square','beach','market','garden'))=6
    AND (SELECT count(*) FROM people)=3 AND (SELECT count(*) FROM people
      WHERE personaId IN ('sage','star','tide'))=3
    AND (SELECT count(*) FROM world_entities WHERE fixed=1 AND id IN
      ('coast-hook','coast-pool','coast-bench','coast-rack'))=4`).get(), 'SLOT_LAYOUT_MISMATCH');
  check(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' &&
    !db.prepare('PRAGMA foreign_key_check').get(), 'SLOT_INTEGRITY_FAILED');
  return meta.id;
}

// Only a cleanly closed database with no sidecars may be read as immutable.
// This avoids creating a WAL or SHM during preflight. Pin both store and file
// identity so a missing or substituted database never reaches labWorld's seed.
function identify(file, slot, expected) {
  const { dev, ino, size } = privateFile(file);
  check(size > 0);
  if (expected) {
    const recorded = JSON.parse(expected);
    check(Array.isArray(recorded) && recorded[0] === slot && recorded[1] === dev && recorded[2] === ino,
      'SLOT_IDENTITY_MISMATCH');
  }
  const reader = new DatabaseSync(`${pathToFileURL(file).href}?immutable=1`, { readOnly: true });
  try {
    reader.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    check(reader.location() === file);
    return JSON.stringify([slot, dev, ino, verifyLab(reader)]);
  } finally { reader.close(); }
}

function reserve(root, slot, newOnly) {
  check(typeof slot === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/.test(slot), 'INVALID_SLOT');
  privateDir(root, true);
  const folder = join(root, slot), file = join(folder, main), witness = join(folder, marker);
  let fresh = true;
  try { mkdirSync(folder, { mode: 0o700 }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    check(!newOnly, 'SLOT_EXISTS');
    fresh = false;
  }
  inspect(root, folder);
  if (!fresh) check(exists(join(folder, 'writer.lock')), 'INCOMPLETE_SLOT');
  const unlock = acquireWriter(folder);
  function verifyClosed() {
    inspect(root, folder, true);
    const expected = fresh ? null : readFileSync(witness, 'utf8');
    const id = identify(file, slot, expected);
    if (fresh) writeFileSync(witness, id, { flag: 'wx', mode: 0o600 });
    else check(expected === id, 'SLOT_IDENTITY_MISMATCH');
  }
  try {
    if (fresh) check(!exists(file) && !exists(witness));
    else {
      check(exists(file) && exists(witness), 'INCOMPLETE_SLOT');
      verifyClosed();
    }
  } catch (error) { unlock(); throw error; }
  return { folder, file, verifyClosed, unlock };
}

// Keep the CLI fixture and its optional backups under their historical
// temporary root. This port is never returned by the mounted harbor.
export function acquireSlot(slot) {
  return acquire(`/tmp/ema-resident-${process.getuid()}`,slot);
}

export function acquireHarborSlot(subject, useLife) {
  check(typeof subject === 'string' && /^[a-f0-9]{64}$/.test(subject) && typeof useLife === 'boolean');
  const slot = digest(['harbor-slot-v1', subject, useLife]).slice(0, 32);
  const { file, release } = acquire(join(homedir(), '.ema-harbor'), slot);
  return Object.freeze({ file, release });
}

function acquire(root, slot) {
  const { folder, file, verifyClosed, unlock } = reserve(root, slot, false);
  let released = false, saving = false;
  async function backup(store, name) {
    check(!released && !saving, 'SLOT_NOT_AVAILABLE');
    inspect(root, folder, true, true);
    check(store?.projectId === project && store.worldInstanceId === world && store.db instanceof DatabaseSync &&
      store.db.isOpen && !store.db.isTransaction && store.db.location() === file, 'SLOT_SOURCE_MISMATCH');
    check(verifyLab(store.db) === store.databaseId, 'SLOT_IDENTITY_MISMATCH');
    const target = reserve(root, name, true);
    saving = true;
    try {
      const result = await store.backup(target.file);
      check(result.databaseId === store.databaseId, 'SLOT_IDENTITY_MISMATCH');
      target.verifyClosed();
      return { ...result, file: target.file };
    } finally { saving = false; target.unlock(); }
  }
  function release() {
    if (released) return;
    // Close the lab first. Do not drop mutual exclusion under a live writer.
    check(!saving && !exists(file + '-wal') && !exists(file + '-shm'), 'SLOT_ACTIVE');
    try { if (exists(file)) verifyClosed(); }
    finally { released = true; unlock(); }
  }
  return Object.freeze({ file, release, backup });
}
