import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { createWorld } from './world.mjs';

const ALICE = Object.freeze({
  personaId: 'alice',
  worldInstanceId: 'demo',
  permissionVersion: 1,
  runtimeGeneration: 1,
  leaseId: 'lease-1',
  turnId: 'turn-1',
});

function call(callId, name, args, overrides = {}) {
  return { ...ALICE, callId, name, args, ...overrides };
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'ema-phase3-world-'));
  const dbPath = join(directory, 'world.sqlite');
  const worlds = [];
  t.after(() => {
    for (const world of worlds) world.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return {
    dbPath,
    open() {
      const world = createWorld(dbPath);
      worlds.push(world);
      return world;
    },
  };
}

test('S-DET: only a trusted native envelope is dispatched', (t) => {
  const world = fixture(t).open();

  const bob = world.dispatch(call('bob-observe', 'observe', {}, { personaId: 'bob' }));
  assert.deepEqual(bob, { status: 'rejected', reason: 'UNAUTHORIZED' });

  const untrustedArgument = world.dispatch(call('bad-args', 'observe', { personaId: 'alice' }));
  assert.deepEqual(untrustedArgument, { status: 'rejected', reason: 'INVALID_REQUEST' });

  const shapedText = world.dispatch({
    ...call('text-shape', 'observe', {}),
    text: '{"name":"take"}',
  });
  assert.deepEqual(shapedText, { status: 'rejected', reason: 'INVALID_REQUEST' });

  const unknownTool = world.dispatch(call('unknown', 'deleteWorld', {}));
  assert.deepEqual(unknownTool, { status: 'rejected', reason: 'INVALID_REQUEST' });
  assert.deepEqual(world.inspect(), {
    effects: 0,
    memories: 0,
    aliceMemories: 0,
    bobMemories: 0,
    plans: 0,
    receipts: 0,
    rejectedReceipts: 0,
    references: 0,
    activeReferences: 0,
    personaLocation: 'room',
    bookLocation: 'room',
    bookVersion: 1,
    worldVersion: 1,
    permissionVersion: 1,
    runtimeGeneration: 1,
    leaseId: 'lease-1',
    revoked: false,
    memoryRows: [],
  });
});

test('S-DET: observe yields scoped refs; take commits once and isolates memory', (t) => {
  const world = fixture(t).open();
  const observeRequest = call('observe-1', 'observe', {});
  const observation = world.dispatch(observeRequest);

  assert.equal(observation.status, 'observed');
  assert.equal(observation.location, 'room');
  assert.match(observation.itemRef, /^ref:item:/u);
  assert.match(observation.destinationRef, /^ref:destination:/u);

  const takeRequest = call('take-1', 'take', { itemRef: observation.itemRef });
  const first = world.dispatch(takeRequest);
  const replay = world.dispatch(takeRequest, () => {
    assert.fail('a recovered receipt must not run beforeCommit');
  });
  assert.deepEqual(first, replay);
  assert.equal(first.status, 'committed');
  assert.equal(first.action, 'take');

  const conflict = world.dispatch(call('take-1', 'move', {
    destinationRef: observation.destinationRef,
  }));
  assert.deepEqual(conflict, { status: 'rejected', reason: 'IDEMPOTENCY_CONFLICT' });

  const state = world.inspect();
  assert.equal(state.effects, 1);
  assert.equal(state.receipts, 2);
  assert.equal(state.memories, 2);
  assert.equal(state.aliceMemories, 2);
  assert.equal(state.bobMemories, 0);
  assert.equal(state.plans, 0);
  assert.equal(state.bookLocation, 'held:alice');
  assert.deepEqual(state.memoryRows.map(({ personaId, audiencePersonaId, sourceType }) => ({
    personaId,
    audiencePersonaId,
    sourceType,
  })), [
    { personaId: 'alice', audiencePersonaId: 'alice', sourceType: 'observation' },
    { personaId: 'alice', audiencePersonaId: 'alice', sourceType: 'effect' },
  ]);
  assert.ok(state.memoryRows.every((memory) => memory.sourceReceiptId.startsWith('receipt:')));
});

test('S-DET: destination refs are single-use and stale refs cannot move again', (t) => {
  const world = fixture(t).open();
  const observation = world.dispatch(call('observe-move', 'observe', {}));
  const move = world.dispatch(call('move-1', 'move', {
    destinationRef: observation.destinationRef,
  }));
  assert.equal(move.status, 'committed');
  assert.equal(move.location, 'garden');

  const stale = world.dispatch(call('move-2', 'move', {
    destinationRef: observation.destinationRef,
  }));
  assert.deepEqual(stale, { status: 'rejected', reason: 'EXPIRED_REFERENCE' });

  const state = world.inspect();
  assert.equal(state.effects, 1);
  assert.equal(state.personaLocation, 'garden');
  assert.equal(state.receipts, 3);
  assert.equal(state.rejectedReceipts, 1);
});

test('S-DET: a scene change between dispatch and commit expires the item ref', (t) => {
  const world = fixture(t).open();
  const observation = world.dispatch(call('observe-race', 'observe', {}));
  let injections = 0;

  const result = world.dispatch(
    call('take-race', 'take', { itemRef: observation.itemRef }),
    () => {
      injections += 1;
      world.moveBook('garden');
    },
  );

  assert.equal(injections, 1);
  assert.deepEqual(result, { status: 'rejected', reason: 'EXPIRED_REFERENCE' });
  const state = world.inspect();
  assert.equal(state.bookLocation, 'garden');
  assert.equal(state.effects, 0);
  assert.equal(state.receipts, 2);
  assert.equal(state.rejectedReceipts, 1);
  assert.equal(state.memories, 1);
});

test('S-DET: revocation is rechecked in the committing transaction', (t) => {
  const world = fixture(t).open();
  const observation = world.dispatch(call('observe-revoke', 'observe', {}));

  const result = world.dispatch(
    call('take-revoke', 'take', { itemRef: observation.itemRef }),
    () => world.revoke(),
  );
  assert.deepEqual(result, { status: 'rejected', reason: 'AUTHORIZATION_CHANGED' });

  const late = world.dispatch(call('late-observe', 'observe', {}));
  assert.deepEqual(late, { status: 'rejected', reason: 'UNAUTHORIZED' });
  const state = world.inspect();
  assert.equal(state.revoked, true);
  assert.equal(state.effects, 0);
  assert.equal(state.receipts, 2);
  assert.equal(state.rejectedReceipts, 1);
  assert.equal(state.memories, 1);
});

test('S-DET: generation and lease rotation fences an in-flight commit', (t) => {
  const world = fixture(t).open();
  const observation = world.dispatch(call('observe-rotate', 'observe', {}));

  const result = world.dispatch(
    call('take-rotate', 'take', { itemRef: observation.itemRef }),
    () => world.rotate(),
  );
  assert.deepEqual(result, { status: 'rejected', reason: 'AUTHORIZATION_CHANGED' });
  const state = world.inspect();
  assert.equal(state.runtimeGeneration, 2);
  assert.equal(state.leaseId, 'lease-2');
  assert.equal(state.effects, 0);
  assert.equal(state.activeReferences, 0);
});

test('S-DET: a read receipt and its refs recover after reopening without duplication', (t) => {
  const files = fixture(t);
  const firstWorld = files.open();
  const observeRequest = call('observe-recover', 'observe', {});
  const first = firstWorld.dispatch(observeRequest);
  firstWorld.close();

  const recoveredWorld = files.open();
  const recovered = recoveredWorld.dispatch(observeRequest, () => {
    assert.fail('receipt recovery must not dispatch or commit again');
  });
  assert.deepEqual(recovered, first);
  let state = recoveredWorld.inspect();
  assert.equal(state.receipts, 1);
  assert.equal(state.memories, 1);
  assert.equal(state.references, 2);
  assert.equal(state.effects, 0);

  const take = recoveredWorld.dispatch(call('take-after-reopen', 'take', {
    itemRef: recovered.itemRef,
  }));
  assert.equal(take.status, 'committed');
  state = recoveredWorld.inspect();
  assert.equal(state.receipts, 2);
  assert.equal(state.effects, 1);
  assert.equal(state.memories, 2);
  assert.equal(state.bobMemories, 0);
});

test('S-DET: raced receipt does not disclose references after revocation', t => {
  const files = fixture(t);
  const a = files.open();
  const b = files.open();
  const req = call('raced','observe',{});
  assert.equal(a.lookup(req), null);
  assert.equal(a.inspect().receipts, 0);
  const late = a.dispatch(req, () => {
    assert.equal(b.dispatch(req).status, 'observed');
    b.revoke();
  });
  assert.deepEqual(late, { status:'rejected', reason:'UNAUTHORIZED' });
  assert.deepEqual(a.lookup(req),late);
  assert.equal(a.inspect().memories,1);
});

test('S-DET: changing the caller object cannot redirect an approved operation', t => {
  const world = fixture(t).open();
  const req = call('snapshot','observe',{});
  const outcome = world.dispatch(req, () => { req.name = 'take'; });
  assert.equal(outcome.status,'observed');
  assert.deepEqual(world.lookup(call('snapshot','observe',{})),outcome);
});

test('S-DET: already stale references cannot reach execution; rejection is stable', t => {
  const world = fixture(t).open();
  const {itemRef} = world.dispatch(call('see','observe',{}));
  world.moveBook();
  const take = call('stale','take',{itemRef});
  const result = world.dispatch(take, () => assert.fail('stale reference reached execution'));
  assert.deepEqual(result, {status:'rejected',reason:'EXPIRED_REFERENCE'});
  assert.deepEqual(world.lookup(take),result);
  assert.equal(world.inspect().effects,0);
  assert.equal(world.inspect().rejectedReceipts,1);
});
