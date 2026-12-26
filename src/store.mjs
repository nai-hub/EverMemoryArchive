import { createHash, randomUUID } from 'node:crypto';
import { closeSync, createReadStream, linkSync, lstatSync, mkdtempSync, openSync, realpathSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { types } from 'node:util';

// A single synchronous fence belongs to this invocation of tx, not to a
// wrapper around its callback. No other callback runs between it and COMMIT.
const fences = new WeakMap();
export function beforeCommit(db, guard) {
  if (fences.get(db) !== null || typeof guard !== 'function' || types.isAsyncFunction(guard) || types.isGeneratorFunction(guard)) {
    throw new Error('Invalid transaction fence');
  }
  fences.set(db, guard);
}

const APPLICATION_ID = 0x454d4134; // EMA4
const LAYOUT = 1;
const BUSY_MS = 2000;
const CHECKPOINT_PAGES = 1000;
const companions = ['-wal', '-shm', '-journal'];

// File names are supplied by the trusted host in a private, isolated directory.
// Never follow aliases or adopt an orphan journal as part of a new database.
function inspectPath(file, mustBeNew) {
  if (typeof file !== 'string' || !isAbsolute(file) || resolve(file) !== file || file.includes('\0') ||
      file.split(sep).some(part => part === '.ema_dev' || part === '.penguin') ||
      companions.some(suffix => file.endsWith(suffix)) || realpathSync(dirname(file)) !== dirname(file)) {
    throw new Error('Expected an absolute isolated database path');
  }
  const entry = path => lstatSync(path, { throwIfNoEntry: false });
  const main = entry(file);
  if (main && mustBeNew) throw new Error('Backup destination already exists');
  for (const stat of [main, ...companions.map(suffix => entry(file + suffix))]) {
    if (stat && (!main || !stat.isFile() || stat.nlink !== 1)) throw new Error('Unsafe database file or sidecar');
  }
  return !!main;
}

function reserve(file) {
  closeSync(openSync(file, 'wx', 0o600));
}

function pragma(db, name) {
  return Object.values(db.prepare(`PRAGMA ${name}`).get())[0];
}

function configure(db, memory) {
  const mode = memory ? 'memory' : 'wal';
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=${BUSY_MS};
           PRAGMA journal_mode=${mode}; PRAGMA synchronous=FULL; PRAGMA wal_autocheckpoint=${CHECKPOINT_PAGES}`);
  const required = { foreign_keys: 1, trusted_schema: 0, busy_timeout: BUSY_MS,
    journal_mode: mode, synchronous: 2, wal_autocheckpoint: CHECKPOINT_PAGES };
  for (const [name, value] of Object.entries(required)) {
    if (pragma(db, name) !== value) throw new Error(`Unsafe SQLite policy: ${name}`);
  }
}

function initialize(db, { projectId, worldInstanceId }) {
  db.exec(`BEGIN IMMEDIATE;
    PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${LAYOUT};
    CREATE TABLE ema_store (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), database_id TEXT NOT NULL,
      project_id TEXT NOT NULL, world_instance_id TEXT NOT NULL,
      recovery_generation INTEGER NOT NULL CHECK(recovery_generation=1),
      host_ms INTEGER NOT NULL CHECK(host_ms BETWEEN 0 AND 9007199254740991)
    ) STRICT`);
  db.prepare('INSERT INTO ema_store VALUES (1, ?, ?, ?, 1, 0)').run(randomUUID(), projectId, worldInstanceId);
  db.exec('COMMIT');
}

function identity(db, expected) {
  if (pragma(db, 'application_id') !== APPLICATION_ID || pragma(db, 'user_version') !== LAYOUT ||
      !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ema_store' AND type='table'").get()) {
    throw new Error('Unrecognized database or incompatible layout');
  }
  const row = db.prepare(`SELECT database_id AS databaseId, project_id AS projectId,
    world_instance_id AS worldInstanceId, recovery_generation AS recoveryGeneration, host_ms AS hostMs
    FROM main.ema_store WHERE singleton=1`).get();
  if (!row || !row.databaseId || row.projectId !== expected.projectId || row.worldInstanceId !== expected.worldInstanceId ||
      (expected.databaseId && row.databaseId !== expected.databaseId) || row.recoveryGeneration !== 1 ||
      !Number.isSafeInteger(row.hostMs) || row.hostMs < 0) throw new Error('Database identity mismatch');
  return { ...row, layoutVersion: LAYOUT };
}

function verify(file, expected) {
  const reader = new DatabaseSync(file, { readOnly: true, timeout: BUSY_MS });
  try {
    reader.exec('PRAGMA trusted_schema=OFF');
    const metadata = identity(reader, expected);
    if (pragma(reader, 'integrity_check') !== 'ok' || reader.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('Database integrity check failed');
    }
    return metadata;
  } finally {
    reader.close();
  }
}

async function snapshot(db, destination, expected) {
  inspectPath(destination, true);
  // Publish only the verified main file; link never replaces an existing name.
  const dir = mkdtempSync(join(dirname(destination), '.ema-backup-'));
  const staged = join(dir, 'copy.sqlite');
  try {
    reserve(staged);
    const pages = await sqliteBackup(db, staged);
    const metadata = verify(staged, expected);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(staged)) hash.update(chunk);
    inspectPath(destination, true);
    linkSync(staged, destination);
    return { ...metadata, pages, sha256: hash.digest('hex') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The caller owns the read transaction for the entire multi-store cut.
export async function backupPinnedStore(reader, destination, expected) {
  if (!reader.isTransaction || !pragma(reader, 'query_only') || pragma(reader, 'journal_mode') !== 'wal') {
    throw Error('Expected pinned WAL reader');
  }
  return snapshot(reader, destination, identity(reader, expected));
}

// Maintenance snapshots share no business writer or journal configuration.
export async function backupExistingStore({file,projectId,worldInstanceId},destination) {
  if (!inspectPath(file, false)) throw Error('Missing database');
  const before = lstatSync(file);
  const reader = new DatabaseSync(file, { readOnly: true, timeout: BUSY_MS });
  try {
    const after = lstatSync(file);
    if (before.ino !== after.ino || before.dev !== after.dev || !after.isFile() || after.nlink !== 1) {
      throw Error('Database path changed during open');
    }
    reader.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return await snapshot(reader, destination, identity(reader, { projectId, worldInstanceId }));
  } finally {
    reader.close();
  }
}

export function openStore({ file, projectId, worldInstanceId, clock = Date.now }) {
  if (![projectId, worldInstanceId].every(id => typeof id === 'string' && id.trim() && !id.includes('\0')) ||
      typeof clock !== 'function') throw new TypeError('Invalid store scope or clock');
  const scope = { projectId, worldInstanceId };
  const memory = file === ':memory:';
  const existing = !memory && inspectPath(file, false);
  // Reject foreign files before setting persistent journal mode or running DDL.
  const expected = existing ? verify(file, scope) : scope;
  if (!memory && !existing) reserve(file);
  const beforeOpen = memory ? null : lstatSync(file);
  const db = new DatabaseSync(file, { timeout: BUSY_MS });
  try {
    if (beforeOpen) {
      const afterOpen = lstatSync(file);
      if (beforeOpen.ino !== afterOpen.ino || beforeOpen.dev !== afterOpen.dev ||
          !afterOpen.isFile() || afterOpen.nlink !== 1) throw Error('Database path changed during open');
    }
    if (existing) identity(db, expected);
    configure(db, memory);
    if (!existing) initialize(db, scope);
    const metadata = identity(db, expected);
    const advance = db.prepare(`UPDATE main.ema_store SET host_ms=max(host_ms, ?)
      WHERE singleton=1 AND database_id=? AND host_ms<? RETURNING host_ms`);
    const watermark=db.prepare('SELECT host_ms FROM main.ema_store WHERE singleton=1 AND database_id=?');
    let highWater = metadata.hostMs;
    let backingUp = false;

    function now() {
      const ms = clock();
      if (!Number.isSafeInteger(ms) || ms < 0) throw new RangeError('Invalid host milliseconds');
      // Never rewrite an equal sample. A concurrent writer may already have advanced it.
      const sample=Math.max(highWater,ms);
      highWater=(advance.get(sample,metadata.databaseId,sample) ?? watermark.get(metadata.databaseId)).host_ms;
      return highWater;
    }

    function tx(fn) {
      if (typeof fn !== 'function' || types.isAsyncFunction(fn) || types.isGeneratorFunction(fn)) {
        throw new TypeError('Transaction callback must be synchronous');
      }
      if (db.isTransaction) throw new Error('Nested transaction');
      const before = highWater;
      db.exec('BEGIN IMMEDIATE');
      try {
        identity(db, metadata);
        fences.set(db, null);
        const result = fn(db);
        if (typeof result?.then === 'function') {
          if (types.isPromise(result)) result.catch(() => {});
          throw new TypeError('Transaction callback must be synchronous');
        }
        const guard = fences.get(db);
        fences.delete(db);
        if (guard && guard() !== true) throw new Error('Transaction fence failed');
        db.exec('COMMIT');
        return result;
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        // Roll back business effects, not elapsed host time already observed by the caller.
        if (highWater > before) advance.get(highWater, metadata.databaseId, highWater);
        throw error;
      } finally {
        fences.delete(db);
      }
    }

    async function backup(destination) {
      if (!db.isOpen || db.isTransaction || backingUp) throw new Error('Store not available for backup');
      backingUp = true;
      try {
        return await snapshot(db, destination, metadata);
      } finally {
        backingUp = false;
      }
    }

    function close() {
      if (!db.isOpen) return;
      if (backingUp || db.isTransaction) throw new Error('Store has active work');
      db.close();
    }

    return { db, tx, now, backup, close, databaseId: metadata.databaseId, projectId, worldInstanceId };
  } catch (error) {
    db.close();
    throw error;
  }
}

export class Server {
  #resources = [];
  #pending = new Set();
  #stopping;

  static async create(factories) {
    const server = new Server();
    try {
      for (const factory of factories) {
        const resource = await factory();
        if (typeof resource?.stop !== 'function') throw new TypeError('Resource must implement stop()');
        server.#resources.push(resource);
      }
      return server;
    } catch (error) {
      try {
        await server.stop();
      } catch (rollback) {
        throw new AggregateError([error, ...rollback.errors], 'Startup and rollback failed', { cause: error });
      }
      throw error;
    }
  }

  // Admission and registration are synchronous, before work gets its first turn.
  run(fn) {
    if (this.#stopping) return Promise.reject(new Error('Server is stopping'));
    if (typeof fn !== 'function') return Promise.reject(new TypeError('Expected work function'));
    const task = Promise.resolve().then(fn);
    this.#pending.add(task);
    const done = () => this.#pending.delete(task);
    task.then(done, done);
    return task;
  }

  stop() {
    return this.#stopping ??= this.#drain();
  }

  async #drain() {
    await Promise.allSettled(this.#pending);
    const errors = [];
    while (this.#resources.length) {
      try {
        await this.#resources.pop().stop();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Resource shutdown failed');
  }
}
