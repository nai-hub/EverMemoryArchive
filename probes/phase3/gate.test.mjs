import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGate, policy, ceiling } from './gate.mjs';

test('S-DET: unknown cost, hidden attempts, unsupported routes and excess input never reserve', t => {
  const gate = createGate(':memory:', 1);
  t.after(gate.close);
  for (const change of [{ route: 'embedding' }, { route: 'paid-tool' }, { retries: 1 },
    { totalOutput: undefined }, { reasoning: 1 }, { fee: null }, { inputPrice: undefined }, { attachment: true }]) {
    assert.equal(gate.admit('a', 'x', { ...policy, ...change }), false);
  }
  assert.equal(gate.admit('a', 'x'.repeat(1001), policy), false);
  assert.equal(gate.stats().admitted, 0);
  assert.equal(gate.admit('a', 'x'.repeat(1000), policy), true);
  assert.equal(gate.stats().pending, 3040);
  assert.equal(gate.admit('retry', 'x', policy), false);
  assert.equal(gate.settle('a'), true);
  assert.equal(gate.settle('a'), false);
  assert.equal(gate.admit('next', 'x', policy), false);
  assert.deepEqual(gate.stats(), { attempts: 1, admitted: ceiling, charged: 3040, pending: 0 });
});

test('S-DET: replay and changed payload cannot spend the same attempt twice', t => {
  const gate = createGate(':memory:', 3);
  t.after(gate.close);
  assert.ok(gate.admit('a', 'text', policy));
  assert.equal(gate.admit('a', 'text', policy), false);
  assert.equal(gate.admit('a', 'changed', policy), false);
  assert.equal(gate.stats().attempts, 1);
});
