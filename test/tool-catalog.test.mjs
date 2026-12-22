import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lifeV5Definition,
  lifeV6Definition,
  lifeV7Definition,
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
  sceneTownTools,
  bionicTownTools,
  ecologyTownTools,
  culinaryTownTools,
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
