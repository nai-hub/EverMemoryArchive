import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toolDefinition,
  lifeV2Definition,
  lifeV3Definition,
  lifeV5Definition,
  lifeV6Definition,
  lifeV7Definition,
  validArgs,
  validV2,
  validV3,
  validV5,
  validV6,
  validV7,
} from '../src/life-tools.mjs';

test('14-M4-A: lifeV7Definition extends use to 0..5 inputRefs and delegates all other tools', () => {
  const useV7 = lifeV7Definition('use');
  assert.equal(useV7.name, 'use');
  assert.equal(
    useV7.description,
    'Use one visible declared affordance, with up to 5 authorized input references or optional text when the affordance accepts text.',
  );
  assert.deepEqual(useV7.parameters.required, ['targetRef', 'affordanceRef']);
  assert.equal(useV7.parameters.additionalProperties, false);
  assert.deepEqual(useV7.parameters.properties.inputRefs, {
    type: 'array',
    items: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_.:-]+$' },
    minItems: 0,
    maxItems: 5,
  });
  assert.deepEqual(useV7.parameters.properties.text, {
    type: 'string',
    minLength: 1,
    maxLength: 160,
  });

  // Non-use tools match lifeV5Definition / lifeV6Definition
  for (const name of ['observe', 'inspect', 'move', 'focus', 'remember', 'recall', 'rememberIntent', 'viewPlan']) {
    assert.deepEqual(lifeV7Definition(name), lifeV5Definition(name));
    assert.deepEqual(lifeV7Definition(name), lifeV6Definition(name));
  }

  // Legacy ema-tools/1..6 definitions stay completely unchanged
  assert.equal(toolDefinition('use').parameters.properties.inputRefs.minItems, 1);
  assert.equal(toolDefinition('use').parameters.properties.inputRefs.maxItems, 1);
  assert.equal(lifeV2Definition('use').parameters.properties.inputRefs.maxItems, 1);
  assert.equal(lifeV3Definition('use').parameters.properties.inputRefs.minItems, 0);
  assert.equal(lifeV3Definition('use').parameters.properties.inputRefs.maxItems, 1);
  assert.equal(lifeV5Definition('use').parameters.properties.inputRefs.maxItems, 1);
  assert.equal(Object.hasOwn(lifeV5Definition('use').parameters.properties, 'text'), false);
  assert.equal(lifeV6Definition('use').parameters.properties.inputRefs.maxItems, 3);
});

test('14-M4-A: validV7 accepts 0..5 inputRefs, rejects 6+, validates text, and preserves v1..v6 behavior', () => {
  const base = { targetRef: 'target_1', affordanceRef: 'aff_1' };

  // Valid inputRefs counts: omitted, 0, 1, 2, 3, 4, 5
  assert.equal(validV7('use', base), true);
  assert.equal(validV7('use', { ...base, inputRefs: [] }), true);
  assert.equal(validV7('use', { ...base, inputRefs: ['i1'] }), true);
  assert.equal(validV7('use', { ...base, inputRefs: ['i1', 'i2'] }), true);
  assert.equal(validV7('use', { ...base, inputRefs: ['i1', 'i2', 'i3'] }), true);
  assert.equal(validV7('use', { ...base, inputRefs: ['i1', 'i2', 'i3', 'i4'] }), true);
  assert.equal(validV7('use', { ...base, inputRefs: ['i1', 'i2', 'i3', 'i4', 'i5'] }), true);

  // Valid text & combined inputRefs + text
  assert.equal(validV7('use', { ...base, text: '煮一壶茉莉花茶' }), true);
  assert.equal(validV7('use', { ...base, text: 'a'.repeat(160) }), true);
  assert.equal(validV7('use', { ...base, inputRefs: ['i1', 'i2', 'i3', 'i4', 'i5'], text: '海鲜烩饭配料' }), true);

  // 6 inputRefs rejected
  assert.equal(validV7('use', { ...base, inputRefs: ['i1', 'i2', 'i3', 'i4', 'i5', 'i6'] }), false);
  // Malformed ref / text / shape rejected
  assert.equal(validV7('use', { ...base, inputRefs: ['bad ref'] }), false);
  assert.equal(validV7('use', { ...base, text: '' }), false);
  assert.equal(validV7('use', { ...base, text: '   ' }), false);
  assert.equal(validV7('use', { ...base, text: '\t\n ' }), false);
  assert.equal(validV7('use', { ...base, text: 'a'.repeat(161) }), false);
  assert.equal(validV7('use', { ...base, text: 'hello\0world' }), false);
  assert.equal(validV7('use', { ...base, text: 42 }), false);
  assert.equal(validV7('use', { ...base, extra: 'nope' }), false);
  assert.equal(validV7('use', { targetRef: 'target_1' }), false);
  assert.equal(validV7('use', null), false);

  // Non-use tools delegate to validV5
  assert.equal(validV7('remember', { operation: 'store', kind: 'preference', subject: 'self', value: '喜欢海鲜烩饭' }), true);
  assert.equal(validV7('recall', { query: '海鲜', depth: 'deep' }), true);
  assert.equal(validV7('focus', { targetRef: 'target_1', duration: 15 }), true);

  // Non-regression for ema-tools/1..6
  assert.equal(validArgs('use', { ...base, inputRefs: ['i1'] }), true);
  assert.equal(validArgs('use', { ...base, inputRefs: [] }), false);
  assert.equal(validV2('use', { ...base, inputRefs: ['i1'] }), true);
  assert.equal(validV2('use', { ...base, inputRefs: [] }), false);
  assert.equal(validV3('use', { ...base, inputRefs: [] }), true);
  assert.equal(validV3('use', { ...base, inputRefs: ['i1', 'i2'] }), false);
  assert.equal(validV5('use', { ...base, inputRefs: ['i1', 'i2'] }), false);
  assert.equal(validV5('use', { ...base, text: 'nope' }), false);
  assert.equal(validV6('use', { ...base, inputRefs: ['i1', 'i2', 'i3'] }), true);
  assert.equal(validV6('use', { ...base, inputRefs: ['i1', 'i2', 'i3', 'i4'] }), false);
});
