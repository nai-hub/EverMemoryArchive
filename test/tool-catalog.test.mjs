import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lifeV5Definition,
  lifeV6Definition,
  lifeV7Definition,
  lifeV8Definition,
} from '../src/life-tools.mjs';
import { chatTools } from '../src/conversation-tools.mjs';
import {
  toolCatalogVersion,
  lifeCatalogVersion,
  sceneCatalogVersion,
  chatCatalogVersion,
  bionicCatalogVersion,
  ecologyCatalogVersion,
  culinaryCatalogVersion,
  perceptionCatalogVersion,
  sceneTownTools,
  bionicTownTools,
  ecologyTownTools,
  culinaryTownTools,
  perceptionTownTools,
  toolHandler,
  toolPolicy,
  toolCatalogDigest,
  catalogSnapshot,
  configuredToolPolicy,
  trimToolResult,
} from '../src/tool-catalog.mjs';

test('14-M4-A: ema-tools/7 catalog exports culinaryCatalogVersion/culinaryTownTools and preserves v1..v6 digests', () => {
  assert.equal(culinaryCatalogVersion, 'ema-tools/7');
  assert.equal(Object.isFrozen(culinaryTownTools), true);
  assert.equal(culinaryTownTools, ecologyTownTools);
  assert.equal(culinaryTownTools, bionicTownTools);
  assert.deepEqual(culinaryTownTools, [...sceneTownTools, 'remember']);

  // Verify v1..v6 digests remain unchanged and v7 digest is distinct
  assert.equal(toolCatalogDigest('persona', toolCatalogVersion), '942969b99886ade3ea5e64164e8f5959465cb244dcf2267b18d7d42fa870c846');
  assert.equal(toolCatalogDigest('world_agent', toolCatalogVersion), '972a089ff51349c5d7f547619e9b688e055cda456fca9df61dfcff8e852ff75e');
  assert.equal(toolCatalogDigest('persona', lifeCatalogVersion), '7382df9998047ef5362e5f2a911bddc9b747fc15676a052876b871f3383242fa');
  assert.equal(toolCatalogDigest('persona', sceneCatalogVersion), '6bde46fe442a63dcb3e2c9d2dc634896670d211ae5b890520b204eaacd81b3a7');
  assert.equal(toolCatalogDigest('persona', chatCatalogVersion), '55e7162fd153edf80f6784b01d9b5dfa266a4e2a0c15c5a481221b14c7331f2f');
  const v6Digest = toolCatalogDigest('persona', ecologyCatalogVersion);
  const v7Digest = toolCatalogDigest('persona', culinaryCatalogVersion);
  assert.ok(v6Digest);
  assert.ok(v7Digest);
  assert.notEqual(v7Digest, v6Digest);
  assert.notEqual(v7Digest, toolCatalogDigest('persona', bionicCatalogVersion));

  assert.equal(toolHandler('use'), 'object');
  const usePol = toolPolicy('use');
  assert.equal(usePol.handler, 'object');
  assert.equal(usePol.permission, 'rw');
  assert.equal(usePol.affordance, 'use');
});

test('14-M4-A: configuredToolPolicy, catalogSnapshot and trimToolResult support ema-tools/7 and reject cross-version mismatch', () => {
  const policy = configuredToolPolicy(culinaryTownTools, { catalogVersion: culinaryCatalogVersion });
  assert.equal(policy.catalogVersion, culinaryCatalogVersion);
  assert.equal(policy.catalogDigest, toolCatalogDigest('persona', culinaryCatalogVersion));
  assert.equal(policy.objectGrant, true);

  // Without object tools -> objectGrant false
  const noObjPolicy = configuredToolPolicy(['observe', 'remember'], { catalogVersion: culinaryCatalogVersion });
  assert.equal(noObjPolicy.catalogVersion, culinaryCatalogVersion);
  assert.equal(noObjPolicy.objectGrant, false);

  assert.throws(() => configuredToolPolicy(culinaryTownTools, { catalogVersion: null }), /CATALOG_VERSION_REQUIRED/);
  assert.throws(() => configuredToolPolicy(culinaryTownTools, { catalogVersion: chatCatalogVersion }), /INVALID_POLICY/);
  assert.throws(() => configuredToolPolicy([...culinaryTownTools, 'extraTool'], { catalogVersion: culinaryCatalogVersion }), /INVALID_POLICY/);

  const snapV7 = catalogSnapshot([
    ...culinaryTownTools.map(n => lifeV7Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', culinaryCatalogVersion);
  assert.equal(snapV7.catalogVersion, culinaryCatalogVersion);
  assert.equal(snapV7.summary.find(s => s.name === 'use')?.version, '7');
  assert.equal(snapV7.definitions.find(d => d.name === 'use')?.parameters.properties.inputRefs.maxItems, 5);

  // Cross-version mismatch must fail closed
  assert.throws(() => catalogSnapshot([lifeV6Definition('use')], 'persona', culinaryCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV5Definition('use')], 'persona', culinaryCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV7Definition('use')], 'persona', ecologyCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV7Definition('use')], 'persona', bionicCatalogVersion), /INVALID_TOOL_CATALOG/);

  // trimToolResult works for use and strips forbidden keys
  const safe = trimToolResult('use', { status: 'committed', receiptId: 'secret', turnId: 'secret', output: 'ok' });
  assert.deepEqual(safe, { status: 'committed', output: 'ok' });
});

test('15-M1: ema-tools/8 catalog exports perceptionCatalogVersion/perceptionTownTools, rejects cross-version mismatch, and preserves Layer 2 fields in trimToolResult', () => {
  assert.equal(perceptionCatalogVersion, 'ema-tools/8');
  assert.equal(Object.isFrozen(perceptionTownTools), true);
  assert.equal(perceptionTownTools, culinaryTownTools);

  const v7Digest = toolCatalogDigest('persona', culinaryCatalogVersion);
  const v8Digest = toolCatalogDigest('persona', perceptionCatalogVersion);
  assert.ok(v8Digest);
  assert.notEqual(v8Digest, v7Digest);

  const policy = configuredToolPolicy(perceptionTownTools, { catalogVersion: perceptionCatalogVersion });
  assert.equal(policy.catalogVersion, perceptionCatalogVersion);
  assert.equal(policy.catalogDigest, v8Digest);
  assert.equal(policy.objectGrant, true);

  const snapV8 = catalogSnapshot([
    ...perceptionTownTools.map(n => lifeV8Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', perceptionCatalogVersion);
  assert.equal(snapV8.catalogVersion, perceptionCatalogVersion);
  assert.equal(snapV8.summary.find(s => s.name === 'observe')?.version, '8');
  assert.equal(snapV8.summary.find(s => s.name === 'inspect')?.version, '8');
  assert.equal(snapV8.summary.find(s => s.name === 'put')?.version, '8');

  // Cross-version mismatch rejected
  assert.throws(() => catalogSnapshot([lifeV7Definition('observe')], 'persona', perceptionCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV8Definition('observe')], 'persona', culinaryCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV8Definition('inspect')], 'persona', culinaryCatalogVersion), /INVALID_TOOL_CATALOG/);

  // trimToolResult preserves observe container scope + contentsSummary even with dense scene, inspect pagination, and put/take refs
  const denseItems = Array.from({ length: 16 }, (_, i) => ({
    name: `item-${i}`, itemRef: `ref-${i}`, kind: 'item',
    info: { uses: ['take', 'inspect'], tags: ['a', 'b'] },
  }));
  const obsTrimmed = trimToolResult('observe', {
    status: 'observed',
    scope: 'container',
    receiptId: 'secret',
    container: { name: '木柜', targetRef: 'c-ref', destinationRef: 'd-ref', totalItems: 32 },
    facilities: Array.from({ length: 10 }, (_, i) => ({
      name: `fac-${i}`, facilityRef: `f-${i}`,
      contentsSummary: {
        totalItems: 20,
        categories: [{ category: 'ingredients', label: '烹饪食材', count: 20 }],
        previewNames: ['茉莉花茶', '薄荷', '苹果'],
      },
    })),
    inventory: denseItems,
    items: denseItems,
    areaRef: 'area-0',
    nextAreaRef: 'area-1',
  });
  assert.equal(obsTrimmed.status, 'observed');
  assert.equal(obsTrimmed.scope, 'container');
  assert.equal(obsTrimmed.container.targetRef, 'c-ref');
  assert.equal(obsTrimmed.nextAreaRef, 'area-1');
  assert.equal(Object.hasOwn(obsTrimmed, 'receiptId'), false);

  const inspectTrimmed = trimToolResult('inspect', {
    status: 'inspected',
    opened: true,
    categories: [{ category: 'books', label: '书籍', count: 6 }],
    items: [{ name: '潮汐手记', itemRef: 'book-ref-1' }],
    pageRef: 'p-0',
    nextPageRef: 'p-1',
  });
  assert.equal(inspectTrimmed.pageRef, 'p-0');
  assert.equal(inspectTrimmed.nextPageRef, 'p-1');
  assert.equal(inspectTrimmed.categories[0].category, 'books');
  assert.equal(inspectTrimmed.items[0].itemRef, 'book-ref-1');

  const putTrimmed = trimToolResult('put', {
    status: 'committed',
    container: { name: '公共书架', destinationRef: 'shelf-v2', occupied: 2, capacity: 8 },
    destinationRef: 'shelf-v2',
    hereDestinationRef: 'here-v2',
  });
  assert.equal(putTrimmed.destinationRef, 'shelf-v2');
  assert.equal(putTrimmed.hereDestinationRef, 'here-v2');
  assert.equal(putTrimmed.container.destinationRef, 'shelf-v2');
});
