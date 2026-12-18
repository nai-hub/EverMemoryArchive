import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const INITIAL_IDENTITY = Object.freeze({
  personaId: 'alice',
  worldInstanceId: 'demo',
  permissionVersion: 1,
  runtimeGeneration: 1,
  leaseId: 'lease-1',
  turnId: 'turn-1',
});

const REQUEST_KEYS = Object.freeze([
  'args',
  'callId',
  'leaseId',
  'name',
  'permissionVersion',
  'personaId',
  'runtimeGeneration',
  'turnId',
  'worldInstanceId',
]);
const TOOL_NAMES = new Set(['observe', 'take', 'move']);
const ID_PATTERN = /^[A-Za-z0-9._:-]+$/u;

function isPlainDataObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return false;
  }
  return true;
}

function hasExactKeys(value, expected) {
  if (!isPlainDataObject(value)) return false;
  const actual = Reflect.ownKeys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function validId(value, maximum = 128) {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum && ID_PATTERN.test(value);
}

function validateRequest(request) {
  if (!hasExactKeys(request, REQUEST_KEYS)) return false;
  if (!TOOL_NAMES.has(request.name)) return false;
  if (!validId(request.turnId) || !validId(request.callId)) return false;
  if (!validId(request.personaId) || !validId(request.worldInstanceId)) return false;
  if (!validId(request.leaseId)) return false;
  if (!Number.isSafeInteger(request.permissionVersion) || request.permissionVersion < 1) return false;
  if (!Number.isSafeInteger(request.runtimeGeneration) || request.runtimeGeneration < 1) return false;

  if (request.name === 'observe') return hasExactKeys(request.args, []);
  if (request.name === 'take') {
    return hasExactKeys(request.args, ['itemRef']) &&
      validId(request.args.itemRef, 192) && request.args.itemRef.startsWith('ref:item:');
  }
  return hasExactKeys(request.args, ['destinationRef']) &&
    validId(request.args.destinationRef, 192) && request.args.destinationRef.startsWith('ref:destination:');
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function digestRequest(request) {
  return createHash('sha256')
    .update(canonicalJson({ args: request.args, name: request.name }))
    .digest('hex');
}

function rejected(reason) {
  return { status: 'rejected', reason };
}

function makeId(kind) {
  return `${kind}:${randomUUID()}`;
}

/**
 * Creates a deterministic, synthetic world kernel backed by one SQLite file.
 * The returned API is deliberately synchronous so an injected beforeCommit
 * callback can mutate authoritative state between the two authorization checks.
 */
export function createWorld(dbPath) {
  if (typeof dbPath !== 'string' || dbPath.length === 0) {
    throw new TypeError('dbPath must be a non-empty string');
  }

  const db = new DatabaseSync(dbPath);
  let closed = false;

  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;

    CREATE TABLE IF NOT EXISTS authorization (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      permission_version INTEGER NOT NULL,
      runtime_generation INTEGER NOT NULL,
      lease_id TEXT NOT NULL,
      revoked INTEGER NOT NULL CHECK (revoked IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS world_state (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      persona_location TEXT NOT NULL,
      persona_location_version INTEGER NOT NULL,
      book_location TEXT NOT NULL,
      book_version INTEGER NOT NULL,
      route_version INTEGER NOT NULL,
      world_version INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refs (
      ref_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('item', 'destination')),
      target TEXT NOT NULL,
      target_version INTEGER NOT NULL,
      actor_location_version INTEGER NOT NULL,
      persona_id TEXT NOT NULL,
      world_instance_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      permission_version INTEGER NOT NULL,
      runtime_generation INTEGER NOT NULL,
      lease_id TEXT NOT NULL,
      active INTEGER NOT NULL CHECK (active IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS receipts (
      receipt_id TEXT PRIMARY KEY,
      business_key TEXT NOT NULL UNIQUE,
      request_digest TEXT NOT NULL,
      persona_id TEXT NOT NULL,
      world_instance_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      call_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      args_json TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('observed', 'committed', 'rejected')),
      result_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS effects (
      effect_id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL UNIQUE REFERENCES receipts(receipt_id),
      effect_type TEXT NOT NULL,
      target TEXT NOT NULL,
      resulting_version INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memories (
      memory_id TEXT PRIMARY KEY,
      persona_id TEXT NOT NULL,
      audience_persona_id TEXT NOT NULL,
      source_type TEXT NOT NULL CHECK (source_type IN ('observation', 'effect')),
      source_receipt_id TEXT NOT NULL REFERENCES receipts(receipt_id),
      fact TEXT NOT NULL,
      UNIQUE (persona_id, audience_persona_id, source_receipt_id)
    );

    CREATE TABLE IF NOT EXISTS plans (
      plan_id TEXT PRIMARY KEY,
      persona_id TEXT NOT NULL,
      status TEXT NOT NULL
    );
  `);

  db.prepare(`
    INSERT OR IGNORE INTO authorization
      (singleton, permission_version, runtime_generation, lease_id, revoked)
    VALUES (1, ?, ?, ?, 0)
  `).run(
    INITIAL_IDENTITY.permissionVersion,
    INITIAL_IDENTITY.runtimeGeneration,
    INITIAL_IDENTITY.leaseId,
  );

  db.prepare(`
    INSERT OR IGNORE INTO world_state
      (singleton, persona_location, persona_location_version, book_location, book_version, route_version, world_version)
    VALUES (1, 'room', 1, 'room', 1, 1, 1)
  `).run();

  function assertOpen() {
    if (closed) throw new Error('world is closed');
  }

  function transaction(callback) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Preserve the original failure if SQLite already rolled back.
      }
      throw error;
    }
  }

  function getAuthorization() {
    return db.prepare(`
      SELECT permission_version, runtime_generation, lease_id, revoked
      FROM authorization WHERE singleton = 1
    `).get();
  }

  function getState() {
    return db.prepare(`
      SELECT persona_location, persona_location_version, book_location,
             book_version, route_version, world_version
      FROM world_state WHERE singleton = 1
    `).get();
  }

  function isAuthorized(request) {
    const authorization = getAuthorization();
    return request.personaId === INITIAL_IDENTITY.personaId &&
      request.worldInstanceId === INITIAL_IDENTITY.worldInstanceId &&
      request.turnId === INITIAL_IDENTITY.turnId &&
      request.permissionVersion === authorization.permission_version &&
      request.runtimeGeneration === authorization.runtime_generation &&
      request.leaseId === authorization.lease_id &&
      authorization.revoked === 0;
  }

  function businessKey(request) {
    return canonicalJson({
      callId: request.callId,
      personaId: request.personaId,
      turnId: request.turnId,
      worldInstanceId: request.worldInstanceId,
    });
  }

  function findReceipt(key) {
    return db.prepare(`
      SELECT request_digest, result_json FROM receipts WHERE business_key = ?
    `).get(key);
  }

  function replayOrConflict(key, digest) {
    const existing = findReceipt(key);
    if (!existing) return null;
    if (existing.request_digest !== digest) return rejected('IDEMPOTENCY_CONFLICT');
    return JSON.parse(existing.result_json);
  }

  function insertReceipt(request, key, digest, result) {
    const receiptId = makeId('receipt');
    db.prepare(`
      INSERT INTO receipts
        (receipt_id, business_key, request_digest, persona_id, world_instance_id,
         turn_id, call_id, tool_name, args_json, outcome, result_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      receiptId,
      key,
      digest,
      request.personaId,
      request.worldInstanceId,
      request.turnId,
      request.callId,
      request.name,
      canonicalJson(request.args),
      result.status,
      JSON.stringify(result),
    );
    return receiptId;
  }

  function insertMemory(receiptId, sourceType, fact) {
    db.prepare(`
      INSERT INTO memories
        (memory_id, persona_id, audience_persona_id, source_type, source_receipt_id, fact)
      VALUES (?, 'alice', 'alice', ?, ?, ?)
    `).run(makeId('memory'), sourceType, receiptId, fact);
  }

  function currentDestination(location) {
    if (location === 'room') return 'garden';
    if (location === 'garden') return 'room';
    return null;
  }

  function createReference(kind, target, targetVersion, actorVersion, request) {
    const refId = makeId(`ref:${kind}`);
    db.prepare(`
      INSERT INTO refs
        (ref_id, kind, target, target_version, actor_location_version,
         persona_id, world_instance_id, turn_id, permission_version,
         runtime_generation, lease_id, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      refId,
      kind,
      target,
      targetVersion,
      actorVersion,
      request.personaId,
      request.worldInstanceId,
      request.turnId,
      request.permissionVersion,
      request.runtimeGeneration,
      request.leaseId,
    );
    return refId;
  }

  function validReference(refId, kind, request, state) {
    const reference = db.prepare(`
      SELECT ref_id, kind, target, target_version, actor_location_version,
             persona_id, world_instance_id, turn_id, permission_version,
             runtime_generation, lease_id, active
      FROM refs WHERE ref_id = ?
    `).get(refId);
    if (!reference || reference.active !== 1 || reference.kind !== kind) return null;
    if (reference.persona_id !== request.personaId ||
        reference.world_instance_id !== request.worldInstanceId ||
        reference.turn_id !== request.turnId ||
        reference.permission_version !== request.permissionVersion ||
        reference.runtime_generation !== request.runtimeGeneration ||
        reference.lease_id !== request.leaseId ||
        reference.actor_location_version !== state.persona_location_version) {
      return null;
    }
    if (kind === 'item') {
      if (reference.target !== 'book' ||
          reference.target_version !== state.book_version ||
          state.book_location !== state.persona_location) return null;
    } else if (reference.target_version !== state.route_version ||
               reference.target !== currentDestination(state.persona_location)) {
      return null;
    }
    return reference;
  }

  function commitObserve(request, key, digest) {
    const state = getState();
    const visibleBook = state.book_location === state.persona_location;
    const destination = currentDestination(state.persona_location);
    const itemRef = visibleBook
      ? createReference('item', 'book', state.book_version, state.persona_location_version, request)
      : null;
    const destinationRef = destination
      ? createReference('destination', destination, state.route_version, state.persona_location_version, request)
      : null;
    const result = {
      status: 'observed',
      location: state.persona_location,
      itemRef,
      destinationRef,
      worldVersion: state.world_version,
    };
    const receiptId = insertReceipt(request, key, digest, result);
    insertMemory(
      receiptId,
      'observation',
      visibleBook
        ? `Observed the book at ${state.persona_location}.`
        : `Observed no book at ${state.persona_location}.`,
    );
    return result;
  }

  function commitTake(request, key, digest) {
    const state = getState();
    const reference = validReference(request.args.itemRef, 'item', request, state);
    if (!reference) {
      const result = rejected('EXPIRED_REFERENCE');
      insertReceipt(request, key, digest, result);
      return result;
    }

    const nextBookVersion = state.book_version + 1;
    db.prepare(`
      UPDATE world_state
      SET book_location = 'held:alice', book_version = ?, world_version = world_version + 1
      WHERE singleton = 1
    `).run(nextBookVersion);
    db.prepare(`UPDATE refs SET active = 0 WHERE ref_id = ?`).run(reference.ref_id);

    const result = {
      status: 'committed',
      action: 'take',
      itemRef: request.args.itemRef,
      holding: 'book',
      worldVersion: state.world_version + 1,
    };
    const receiptId = insertReceipt(request, key, digest, result);
    db.prepare(`
      INSERT INTO effects (effect_id, receipt_id, effect_type, target, resulting_version)
      VALUES (?, ?, 'take', 'book', ?)
    `).run(makeId('effect'), receiptId, nextBookVersion);
    insertMemory(receiptId, 'effect', `Took the book from ${state.persona_location}.`);
    return result;
  }

  function commitMove(request, key, digest) {
    const state = getState();
    const reference = validReference(request.args.destinationRef, 'destination', request, state);
    if (!reference) {
      const result = rejected('EXPIRED_REFERENCE');
      insertReceipt(request, key, digest, result);
      return result;
    }

    const nextLocationVersion = state.persona_location_version + 1;
    db.prepare(`
      UPDATE world_state
      SET persona_location = ?, persona_location_version = ?, world_version = world_version + 1
      WHERE singleton = 1
    `).run(reference.target, nextLocationVersion);
    db.prepare(`UPDATE refs SET active = 0 WHERE ref_id = ?`).run(reference.ref_id);

    const result = {
      status: 'committed',
      action: 'move',
      destinationRef: request.args.destinationRef,
      location: reference.target,
      worldVersion: state.world_version + 1,
    };
    const receiptId = insertReceipt(request, key, digest, result);
    db.prepare(`
      INSERT INTO effects (effect_id, receipt_id, effect_type, target, resulting_version)
      VALUES (?, ?, 'move', ?, ?)
    `).run(makeId('effect'), receiptId, reference.target, nextLocationVersion);
    insertMemory(receiptId, 'effect', `Moved from ${state.persona_location} to ${reference.target}.`);
    return result;
  }

  function dispatch(request, beforeCommit) {
    assertOpen();
    if (beforeCommit !== undefined && typeof beforeCommit !== 'function') {
      throw new TypeError('beforeCommit must be a synchronous function');
    }
    if (!validateRequest(request)) return rejected('INVALID_REQUEST');

    request = structuredClone(request);

    // Authorize before returning any receipt. Replay precedes ref validation
    // because a committed operation has consumed its own reference.
    const key = businessKey(request);
    const digest = digestRequest(request);
    const previous = transaction(() => {
      if (!isAuthorized(request)) return rejected('UNAUTHORIZED');
      const known = replayOrConflict(key, digest);
      if (known || request.name === 'observe') return known;
      const kind = request.name === 'take' ? 'item' : 'destination';
      if (validReference(request.args[`${kind}Ref`], kind, request, getState())) return null;
      const result = rejected('EXPIRED_REFERENCE');
      insertReceipt(request, key, digest, result);
      return result;
    });
    if (previous) return previous;

    if (beforeCommit) {
      const injectionResult = beforeCommit();
      if (injectionResult !== null &&
          (typeof injectionResult === 'object' || typeof injectionResult === 'function') &&
          typeof injectionResult.then === 'function') {
        throw new TypeError('beforeCommit must not return a Promise');
      }
    }

    return transaction(() => {
      // A competing dispatcher may have committed while this one waited.
      const raced = replayOrConflict(key, digest);
      if (raced) return isAuthorized(request) ? raced : rejected('UNAUTHORIZED');

      // Second authorization is performed against authoritative state in the
      // same transaction that records either the effect or the rejection.
      if (!isAuthorized(request)) {
        const result = rejected('AUTHORIZATION_CHANGED');
        insertReceipt(request, key, digest, result);
        return result;
      }

      if (request.name === 'observe') return commitObserve(request, key, digest);
      if (request.name === 'take') return commitTake(request, key, digest);
      return commitMove(request, key, digest);
    });
  }

  // Recovery is strictly read-only. A missing receipt must never run a command.
  function lookup(request) {
    assertOpen();
    if (!validateRequest(request)) return rejected('INVALID_REQUEST');
    return transaction(() => isAuthorized(request)
      ? replayOrConflict(businessKey(request), digestRequest(request)) : rejected('UNAUTHORIZED'));
  }

  function revoke() {
    assertOpen();
    return transaction(() => {
      db.prepare(`UPDATE authorization SET revoked = 1 WHERE singleton = 1`).run();
      db.prepare(`UPDATE refs SET active = 0 WHERE active = 1`).run();
      return { revoked: true };
    });
  }

  function moveBook(destination) {
    assertOpen();
    const state = getState();
    const nextDestination = destination ?? (state.book_location === 'room' ? 'garden' : 'room');
    if (nextDestination !== 'room' && nextDestination !== 'garden') {
      throw new TypeError('destination must be room or garden');
    }
    return transaction(() => {
      db.prepare(`
        UPDATE world_state
        SET book_location = ?, book_version = book_version + 1, world_version = world_version + 1
        WHERE singleton = 1
      `).run(nextDestination);
      const updated = getState();
      return { bookLocation: updated.book_location, bookVersion: updated.book_version };
    });
  }

  function rotate(options = {}) {
    assertOpen();
    if (!isPlainDataObject(options)) throw new TypeError('rotate options must be an object');
    const allowedKeys = new Set(['leaseId', 'permissionVersion', 'runtimeGeneration']);
    if (Object.keys(options).some((key) => !allowedKeys.has(key))) {
      throw new TypeError('unknown rotate option');
    }

    return transaction(() => {
      const current = getAuthorization();
      const runtimeGeneration = options.runtimeGeneration ?? current.runtime_generation + 1;
      const permissionVersion = options.permissionVersion ?? current.permission_version;
      const leaseId = options.leaseId ?? `lease-${runtimeGeneration}`;
      if (!Number.isSafeInteger(runtimeGeneration) || runtimeGeneration < 1 ||
          !Number.isSafeInteger(permissionVersion) || permissionVersion < 1 ||
          !validId(leaseId)) {
        throw new TypeError('invalid rotate option');
      }
      db.prepare(`
        UPDATE authorization
        SET permission_version = ?, runtime_generation = ?, lease_id = ?, revoked = 0
        WHERE singleton = 1
      `).run(permissionVersion, runtimeGeneration, leaseId);
      db.prepare(`UPDATE refs SET active = 0 WHERE active = 1`).run();
      return { permissionVersion, runtimeGeneration, leaseId };
    });
  }

  function scalar(sql, ...parameters) {
    return Number(db.prepare(sql).get(...parameters).value);
  }

  function inspect() {
    assertOpen();
    const state = getState();
    const authorization = getAuthorization();
    const memoryRows = db.prepare(`
      SELECT persona_id, audience_persona_id, source_type, source_receipt_id
      FROM memories ORDER BY rowid
    `).all().map((row) => ({
      personaId: row.persona_id,
      audiencePersonaId: row.audience_persona_id,
      sourceType: row.source_type,
      sourceReceiptId: row.source_receipt_id,
    }));

    return {
      effects: scalar(`SELECT COUNT(*) AS value FROM effects`),
      memories: scalar(`SELECT COUNT(*) AS value FROM memories`),
      aliceMemories: scalar(`SELECT COUNT(*) AS value FROM memories WHERE persona_id = 'alice'`),
      bobMemories: scalar(`
        SELECT COUNT(*) AS value FROM memories
        WHERE persona_id = 'bob' OR audience_persona_id = 'bob'
      `),
      plans: scalar(`SELECT COUNT(*) AS value FROM plans`),
      receipts: scalar(`SELECT COUNT(*) AS value FROM receipts`),
      rejectedReceipts: scalar(`SELECT COUNT(*) AS value FROM receipts WHERE outcome = 'rejected'`),
      references: scalar(`SELECT COUNT(*) AS value FROM refs`),
      activeReferences: scalar(`SELECT COUNT(*) AS value FROM refs WHERE active = 1`),
      personaLocation: state.persona_location,
      bookLocation: state.book_location,
      bookVersion: state.book_version,
      worldVersion: state.world_version,
      permissionVersion: authorization.permission_version,
      runtimeGeneration: authorization.runtime_generation,
      leaseId: authorization.lease_id,
      revoked: authorization.revoked === 1,
      memoryRows,
    };
  }

  function close() {
    if (closed) return;
    db.close();
    closed = true;
  }

  return Object.freeze({
    dispatch,
    lookup,
    inspect,
    close,
    revoke,
    moveBook,
    rotate,
  });
}
