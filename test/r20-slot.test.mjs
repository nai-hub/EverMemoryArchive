// Only random, user-private synthetic slots. Retain every archive, including
// failed preflight fixtures; this helper has no delete or replace operation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { acquireSlot } from '../scripts/resident-slot.mjs';
import { labWorld } from '../scripts/resident-lab.mjs';
import { privateDir } from '../src/town-maintenance.mjs';

const root = `/tmp/ema-resident-${process.getuid()}`;
const name = () => `r20-${randomUUID().slice(0, 18)}`;
const writeNew = (path, text = '') => writeFileSync(path, text, { flag: 'wx', mode: 0o600 });
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
function open(slot) {
  const handle = acquireSlot(slot);
  try {
    const lab = labWorld({ coast: true, file: handle.file, clock: () => 1000 });
    return { ...lab, handle, close() { lab.core.close(); handle.release(); } };
  } catch (error) { handle.release(); throw error; }
}

test('R20-09 · fixed short names, no paths, pre-existing directory, symlink, hardlink or orphan journal adoption', () => {
  for (const bad of ['', '.', '..', '/tmp/a', '../a', 'x/y', 'x\\y', 'x\0', 'file:lab', 'x.sqlite', 'a'.repeat(33), null, ['a']]) {
    assert.throws(() => acquireSlot(bad), /INVALID_SLOT/);
  }
  privateDir(root, true);
  const target = name(), folder = join(root, target);
  mkdirSync(folder, { mode: 0o700 });
  assert.throws(() => acquireSlot(target), /INCOMPLETE_SLOT/);
  const alias = name();
  symlinkSync(folder, join(root, alias));
  assert.throws(() => acquireSlot(alias), /UNSAFE_DIRECTORY/);
  const sample = join(folder, 'synthetic');
  writeNew(sample, 'not a slot');
  for (const file of ['writer.lock', 'writer.lock-journal', 'resident.sqlite', 'resident.sqlite-wal', 'resident.sqlite-shm', 'resident.id']) {
    const n = name(), dir = join(root, n);
    mkdirSync(dir, { mode: 0o700 });
    symlinkSync(sample, join(dir, file));
    assert.throws(() => acquireSlot(n), /UNSAFE_FILE/);
  }
  const linked = name();
  mkdirSync(join(root, linked), { mode: 0o700 });
  linkSync(sample, join(root, linked, 'resident.sqlite'));
  assert.throws(() => acquireSlot(linked), /UNSAFE_FILE/);
  assert.equal(readFileSync(sample, 'utf8'), 'not a slot');
});

test('R20-09 · lock excludes both this process and another; close before release, reopen without reseeding', () => {
  const id = name(), a = open(id);
  const { file, release } = a.handle;
  const dbId = a.store.databaseId;
  try {
    assert.equal(dirname(file), join(root, id));
    assert.equal(statSync(root).uid, process.getuid());
    assert.equal(statSync(root).mode & 0o077, 0);
    assert.equal(statSync(file).mode & 0o077, 0);
    assert.throws(release, /SLOT_ACTIVE/);
    assert.throws(() => acquireSlot(id), /WRITER_BUSY/);
    const module = new URL('../scripts/resident-slot.mjs', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import {acquireSlot} from ${JSON.stringify(module)};
      import assert from 'node:assert/strict';
      assert.throws(()=>acquireSlot(${JSON.stringify(id)}), /WRITER_BUSY/);`],
    { env: { HOME: process.env.HOME }, encoding: 'utf8', timeout: 5000 });
    assert.equal(child.status, 0, child.stderr);
    a.core.advance(302);
  } finally { a.close(); }
  release();
  const b = open(id);
  try {
    assert.equal(b.store.databaseId, dbId);
    assert.equal(b.store.db.prepare('SELECT tick FROM world_clock').get().tick, 302);
    assert.equal(b.store.db.prepare('SELECT count(*) n FROM people').get().n, 3);
    assert.equal(b.store.db.prepare('SELECT count(*) n FROM gate_attempt').get().n, 0);
  } finally { b.close(); }
});

test('R20-09 · snapshot is a new slot, preserves receipt and original state, rejects wrong source and never replaces', async () => {
  const id = name(), copy = name(), a = open(id);
  const request = { ref: a.player.state().join, requestId: randomUUID() };
  const receipt = a.player.act(request);
  assert.equal(receipt.status, 'committed');
  const other = labWorld({ coast: true, clock: () => 1000 });
  try {
    await assert.rejects(a.handle.backup(other.store, copy), /SLOT_SOURCE_MISMATCH/);
    await assert.rejects(a.handle.backup(a.store, '../outside'), /INVALID_SLOT/);
    await assert.rejects(a.handle.backup(a.store, id), /SLOT_EXISTS/);
    const pending = a.handle.backup(a.store, copy);
    assert.throws(a.handle.release, /SLOT_ACTIVE/);
    assert.throws(() => acquireSlot(copy), /WRITER_BUSY/);
    const snapshot = await pending;
    assert.equal(dirname(snapshot.file), join(root, copy));
    assert.equal(snapshot.databaseId, a.store.databaseId);
    assert.equal(hash(snapshot.file), snapshot.sha256);
    a.core.advance(400);
    await assert.rejects(a.handle.backup(a.store, copy), /SLOT_EXISTS/);
    assert.equal(hash(snapshot.file), snapshot.sha256);
  } finally { other.core.close(); a.close(); }
  const b = open(copy);
  try {
    assert.equal(b.player.state().present, false);
    assert.deepEqual(b.player.query(request.requestId), receipt);
    const db = b.store.db;
    assert.equal(db.prepare('SELECT tick FROM world_clock').get().tick, 100);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal(db.prepare('SELECT count(*) n FROM world_places').get().n, 6);
  } finally { b.close(); }
});

test('R20-09 · incomplete or unexpected files cannot trigger fresh initialization or recovery', () => {
  const unused = name(), handle = acquireSlot(unused);
  handle.release();
  assert.throws(() => acquireSlot(unused), /INCOMPLETE_SLOT/);
  const id = name(), lab = open(id);
  const { file } = lab.handle;
  lab.close();
  const digest = hash(file);
  writeNew(file + '-journal', 'unexpected');
  assert.throws(() => acquireSlot(id), /UNSAFE_SLOT/);
  assert.equal(hash(file), digest);
  assert.equal(readFileSync(file + '-journal', 'utf8'), 'unexpected');
});

test('R20-09 · a foreign main file cannot be adopted using an unrelated slot witness', () => {
  const id = name(), folder = join(root, id);
  privateDir(root, true);
  mkdirSync(folder, { mode: 0o700 });
  writeNew(join(folder, 'writer.lock'));
  writeNew(join(folder, 'resident.id'), JSON.stringify([name(), 100, 200, 'other']));
  const foreign = join(folder, 'resident.sqlite');
  writeNew(foreign, 'unrecognized fixture, do not open');
  assert.throws(() => acquireSlot(id), /SLOT_IDENTITY_MISMATCH/);
  assert.equal(readFileSync(foreign, 'utf8'), 'unrecognized fixture, do not open');
});
