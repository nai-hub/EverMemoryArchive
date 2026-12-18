import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openStore, Server } from '../src/store.mjs';

const scope = { projectId: 'synthetic', worldInstanceId: 'world-1' };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ema-04a-'));
  const stores = [];
  t.after(() => {
    for (const store of stores) store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const path = name => join(root, name);
  const open = (file = path('world.sqlite'), options = {}) => {
    const store = openStore({ ...scope, file, ...options });
    stores.push(store);
    return store;
  };
  return { open, path };
}

test('04-A: in-memory short transactions commit or roll back, never span await', t => {
  const { db, tx, close } = fixture(t).open(':memory:');
  assert.ok(db instanceof DatabaseSync);
  db.exec('CREATE TABLE samples(id INTEGER PRIMARY KEY)');
  assert.equal(tx(connection => {
    assert.equal(connection, db);
    assert.ok(db.isTransaction);
    assert.throws(() => close(), /active/);
    assert.throws(() => tx(() => {}), /Nested/);
    return db.prepare('INSERT INTO samples VALUES(1)').run().changes;
  }), 1);
  let called = false;
  assert.throws(() => tx(async () => { called = true; }), /synchronous/);
  assert.equal(called, false);
  for (const result of [Promise.resolve(42), { then() {} }]) {
    assert.throws(() => tx(() => {
      db.exec('INSERT INTO samples VALUES(2)');
      return result;
    }), /synchronous/);
    assert.equal(db.isTransaction, false);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM samples').get().n, 1);
  db.exec('CREATE TABLE refs(id INTEGER REFERENCES samples(id) DEFERRABLE INITIALLY DEFERRED)');
  assert.throws(() => tx(() => db.exec('INSERT INTO refs VALUES(2)')), /FOREIGN KEY/);
  assert.equal(db.isTransaction, false);
  assert.equal(db.prepare('SELECT * FROM refs').get(), undefined);
  close();
  close();
  assert.equal(db.isOpen, false);
});

test('04-A: file identity and host time survive rollback, another handle and reopen', t => {
  const { open } = fixture(t);
  let ms = 10;
  const a = open(undefined, { clock: () => ms });
  const b = open(undefined, { clock: () => 5 });
  assert.equal(a.now(), 10);
  assert.equal(b.tx(b.now), 10);
  ms = 20;
  assert.equal(a.tx(a.now), 20);
  assert.equal(b.now(), 20);
  ms = 30;
  assert.throws(() => a.tx(() => {
    assert.equal(a.now(), 30);
    a.db.exec('CREATE TABLE aborted(id INTEGER)');
    throw new Error('abort');
  }), /abort/);
  assert.equal(b.now(), 30);
  assert.equal(b.db.prepare("SELECT name FROM sqlite_schema WHERE name='aborted'").get(), undefined);
  for (ms of [NaN, -1, 2.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(a.now, RangeError);
  a.close();
  b.close();
  const reopened = open(undefined, { clock: () => 1 });
  assert.equal(reopened.databaseId, a.databaseId);
  assert.equal(reopened.now(), 30);
});

test('04-A: BEGIN IMMEDIATE obtains the writer position before callback', t => {
  const { open } = fixture(t);
  const a = open();
  const b = open();
  b.db.exec('PRAGMA busy_timeout=0');
  a.tx(() => assert.throws(() => b.tx(() => assert.fail('second writer admitted')), /locked/));
  assert.equal(b.tx(() => 7), 7);
});

test('04-A: reject foreign, damaged, unscoped or aliased files without adopting them', t => {
  const { path, open } = fixture(t);
  const file = path('other.sqlite');
  const other = new DatabaseSync(file);
  other.exec('CREATE TABLE unrelated(n); INSERT INTO unrelated VALUES(9)');
  other.close();
  const original = readFileSync(file);
  assert.throws(() => open(file), /Unrecognized/);
  assert.deepEqual(readFileSync(file), original);
  for (const text of ['', 'not sqlite']) {
    const damaged = path(`broken${text.length}`);
    writeFileSync(damaged, text, { flag: 'wx' });
    assert.throws(() => open(damaged));
    assert.equal(readFileSync(damaged, 'utf8'), text);
  }
  assert.throws(() => open('relative.sqlite'), /absolute/);
  assert.throws(() => open(undefined, { projectId: '' }), /scope/);
  symlinkSync(file, path('alias'));
  assert.throws(() => open(path('alias')), /Unsafe/);
  writeFileSync(path('orphan-wal'), 'unrelated', { flag: 'wx' });
  assert.throws(() => open(path('orphan')), /Unsafe/);
  assert.equal(existsSync(path('orphan')), false);
  const valid = open();
  assert.throws(() => open(undefined, { projectId: 'different' }), /identity/);
  assert.throws(() => open(undefined, { worldInstanceId: 'different' }), /identity/);
  valid.db.exec('PRAGMA user_version=555');
  valid.close();
  assert.throws(() => open(), /layout/);
});

test('V-R13 (online backup only): live WAL, identity, digest, integrity and independent projection', async t => {
  const { path, open } = fixture(t);
  const src = open(undefined, { clock: () => 55 });
  const destination = path('copy.sqlite');
  src.db.exec(`CREATE TABLE events(seq INTEGER PRIMARY KEY, kind TEXT);
    CREATE TABLE projection(watermark INTEGER REFERENCES events(seq));
    CREATE TABLE unrelated(n INTEGER); PRAGMA wal_checkpoint(TRUNCATE)`);
  src.tx(() => {
    src.db.exec("INSERT INTO events VALUES(1,'observed'); INSERT INTO projection VALUES(1); INSERT INTO unrelated VALUES(7)");
    src.now();
  });
  assert.equal(src.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.ok(statSync(path('world.sqlite-wal')).size > 32);
  const pending = src.backup(destination);
  assert.throws(src.close, /active/);
  const manifest = await pending;
  assert.equal(manifest.databaseId, src.databaseId);
  assert.equal(manifest.hostMs, 55);
  assert.ok(manifest.pages > 0);
  const digest = () => createHash('sha256').update(readFileSync(destination)).digest('hex');
  assert.equal(digest(), manifest.sha256);
  assert.equal(statSync(destination).mode & 0o777, 0o600);
  await assert.rejects(src.backup(destination), /already exists/);
  await assert.rejects(src.backup(path('world.sqlite')), /already exists/);
  await assert.rejects(src.backup('relative'), /absolute/);
  assert.equal(digest(), manifest.sha256);
  src.tx(() => src.db.exec("INSERT INTO events VALUES(2,'later')"));
  const restored = open(destination, { clock: () => 0 });
  assert.equal(restored.databaseId, src.databaseId);
  assert.equal(restored.now(), 55);
  assert.equal(restored.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(restored.db.prepare('SELECT count(*) AS n FROM events').get().n, 1);
  assert.equal(restored.db.prepare('SELECT kind FROM events JOIN projection ON seq=watermark').get().kind, 'observed');
  assert.equal(restored.db.prepare('SELECT n FROM unrelated').get().n, 7);
  assert.equal(src.db.prepare('SELECT max(seq) AS n FROM events').get().n, 2);
});

test('V-R13: failed reference check or destination race never publishes over another file', async t => {
  const { path, open } = fixture(t);
  const src = open(':memory:');
  const file = path('new.sqlite');
  const pending = src.backup(file);
  writeFileSync(file, 'other owner', { flag: 'wx' });
  await assert.rejects(pending, /exists/);
  assert.equal(readFileSync(file, 'utf8'), 'other owner');
  src.db.exec(`PRAGMA foreign_keys=OFF; CREATE TABLE p(id INTEGER PRIMARY KEY);
    CREATE TABLE c(pid REFERENCES p(id)); INSERT INTO c VALUES(1); PRAGMA foreign_keys=ON`);
  await assert.rejects(src.backup(path('invalid')), /integrity/);
  assert.equal(existsSync(path('invalid')), false);
});

const stages = ['database', 'tools', 'channel', 'scheduler'];
for (const failed of stages) {
  test(`V-R12: rollback in reverse on synthetic ${failed} startup failure`, async () => {
    const log = [];
    const active = new Set();
    let db;
    const factories = stages.map(name => async () => {
      log.push(`start:${name}`);
      if (name === failed) throw new Error('startup failure');
      if (name === 'database') db = new DatabaseSync(':memory:');
      active.add(name);
      return { async stop() {
        await Promise.resolve();
        assert.ok(active.delete(name));
        if (name === 'database') db.close();
        log.push(`stop:${name}`);
      } };
    });
    await assert.rejects(Server.create(factories), /startup failure/);
    const n = stages.indexOf(failed);
    assert.deepEqual(log, [...stages.slice(0, n + 1).map(s => `start:${s}`),
      ...stages.slice(0, n).reverse().map(s => `stop:${s}`)]);
    assert.equal(active.size, 0);
    assert.ok(!db?.isOpen);
  });
}

test('V-R12: concurrent stop seals admission and waits for work and reverse async shutdown', async () => {
  const work = Promise.withResolvers();
  const stopping = Promise.withResolvers();
  const release = Promise.withResolvers();
  const log = [];
  const server = await Server.create([
    async () => ({ stop() { log.push('database'); } }),
    async () => ({ async stop() { stopping.resolve(); await release.promise; log.push('scheduler'); } }),
  ]);
  const task = server.run(async () => { await work.promise; log.push('work'); });
  const first = server.stop();
  assert.equal(first, server.stop());
  await assert.rejects(server.run(() => assert.fail('late work')), /stopping/);
  assert.deepEqual(log, []);
  work.resolve();
  await task;
  await stopping.promise;
  assert.deepEqual(log, ['work']);
  release.resolve();
  await first;
  assert.equal(server.stop(), first);
  assert.deepEqual(log, ['work', 'scheduler', 'database']);
});

test('V-R12: cleanup failures do not skip other resources or mask startup failure', async () => {
  const log = [];
  const factories = [
    async () => ({ stop() { log.push('first'); } }),
    async () => ({ stop() { log.push('second'); throw new Error('cleanup'); } }),
  ];
  await assert.rejects(Server.create([...factories, async () => { throw new Error('startup'); }]), error => {
    assert.deepEqual(error.errors.map(e => e.message), ['startup', 'cleanup']);
    return true;
  });
  const server = await Server.create(factories);
  const stopped = server.stop();
  await assert.rejects(stopped, AggregateError);
  assert.equal(server.stop(), stopped);
  assert.deepEqual(log, ['second', 'first', 'second', 'first']);
});
