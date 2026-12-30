import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openStore } from '../src/store.mjs';
import { runtime } from '../src/runtime.mjs';
import { openCore } from '../src/core.mjs';
import { createPenguinPolicy } from '../src/gate.mjs';
import { townIdentity } from '../src/town-identity.mjs';
import { townRoom } from '../src/town-room.mjs';
import { cleanupLedger } from '../src/cleanup.mjs';
import { turnControl } from '../src/turn-control.mjs';
import {
  lifeV5Definition,
  lifeV6Definition,
  validV5,
  validV6,
} from '../src/life-tools.mjs';
import { chatTools } from '../src/conversation-tools.mjs';
import {
  toolCatalogVersion,
  lifeCatalogVersion,
  sceneCatalogVersion,
  chatCatalogVersion,
  bionicCatalogVersion,
  ecologyCatalogVersion,
  sceneTownTools,
  bionicTownTools,
  ecologyTownTools,
  toolHandler,
  toolPolicy,
  toolCatalogDigest,
  catalogSnapshot,
  configuredToolPolicy,
  currentPolicy,
  objectGrants,
  hasObjectGrant,
  trimToolResult,
} from '../src/tool-catalog.mjs';
import seaside from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };

const sdk = await import(join(
  process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js',
));

function runtimeFixture(t) {
  let ms = 1000;
  const store = openStore({ file: ':memory:', projectId: 'p-v6', worldInstanceId: 'w-v6', clock: () => ms });
  t.after(() => store.close());
  const actors = runtime({ ...store, projectId: 'p-v6', worldInstanceId: 'w-v6', validReminder: () => true });
  return { store, actors, tick: v => { ms = v; } };
}

test('R13-13: ema-tools/6 catalog preserves v1..v5 digests, adds zero top-level tools, and extends use', t => {
  assert.equal(ecologyCatalogVersion, 'ema-tools/6');
  assert.equal(Object.isFrozen(ecologyTownTools), true);
  assert.equal(ecologyTownTools, bionicTownTools);
  assert.deepEqual(ecologyTownTools, [...sceneTownTools, 'remember']);

  // Verify v1..v5 digests remain byte-for-byte unchanged
  assert.equal(toolCatalogDigest('persona', toolCatalogVersion), '942969b99886ade3ea5e64164e8f5959465cb244dcf2267b18d7d42fa870c846');
  assert.equal(toolCatalogDigest('world_agent', toolCatalogVersion), '972a089ff51349c5d7f547619e9b688e055cda456fca9df61dfcff8e852ff75e');
  assert.equal(toolCatalogDigest('persona', lifeCatalogVersion), '7382df9998047ef5362e5f2a911bddc9b747fc15676a052876b871f3383242fa');
  assert.equal(toolCatalogDigest('persona', sceneCatalogVersion), '6bde46fe442a63dcb3e2c9d2dc634896670d211ae5b890520b204eaacd81b3a7');
  assert.equal(toolCatalogDigest('persona', chatCatalogVersion), '55e7162fd153edf80f6784b01d9b5dfa266a4e2a0c15c5a481221b14c7331f2f');
  assert.notEqual(toolCatalogDigest('persona', ecologyCatalogVersion), toolCatalogDigest('persona', bionicCatalogVersion));

  assert.equal(toolHandler('use'), 'object');
  const usePol = toolPolicy('use');
  assert.equal(usePol.handler, 'object');
  assert.equal(usePol.permission, 'rw');
  assert.equal(usePol.affordance, 'use');

  const policy = configuredToolPolicy(ecologyTownTools, { catalogVersion: ecologyCatalogVersion });
  assert.equal(policy.catalogVersion, ecologyCatalogVersion);
  assert.equal(policy.catalogDigest, toolCatalogDigest('persona', ecologyCatalogVersion));
  assert.equal(policy.objectGrant, true);
  assert.throws(() => configuredToolPolicy(ecologyTownTools, { catalogVersion: null }), /CATALOG_VERSION_REQUIRED/);
  assert.throws(() => configuredToolPolicy(ecologyTownTools, { catalogVersion: chatCatalogVersion }), /INVALID_POLICY/);
  assert.throws(() => configuredToolPolicy([...ecologyTownTools, 'extraTool'], { catalogVersion: ecologyCatalogVersion }), /INVALID_POLICY/);

  const snapV6 = catalogSnapshot([
    ...ecologyTownTools.map(n => lifeV6Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', ecologyCatalogVersion);
  assert.equal(snapV6.catalogVersion, ecologyCatalogVersion);
  assert.ok(snapV6.names.includes('use'));
  assert.ok(snapV6.names.includes('remember'));
  assert.equal(snapV6.summary.find(s => s.name === 'use')?.version, '6');

  // Cross-version definition mismatch must fail closed
  assert.throws(() => catalogSnapshot([lifeV5Definition('use')], 'persona', ecologyCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV6Definition('use')], 'persona', bionicCatalogVersion), /INVALID_TOOL_CATALOG/);
  assert.throws(() => catalogSnapshot([lifeV6Definition('use')], 'persona', sceneCatalogVersion), /INVALID_TOOL_CATALOG/);

  const safe = trimToolResult('use', { status: 'committed', receiptId: 'secret', turnId: 'secret', output: 'ok' });
  assert.deepEqual(safe, { status: 'committed', output: 'ok' });
});

test('R13-13: validV6 validates use(inputRefs 0..3, text <= 160 non-blank) while validV5 stays strictly v5', () => {
  const useV6 = lifeV6Definition('use');
  assert.deepEqual(useV6.parameters.required, ['targetRef', 'affordanceRef']);
  assert.equal(useV6.parameters.additionalProperties, false);
  assert.deepEqual(useV6.parameters.properties.inputRefs, {
    type: 'array',
    items: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9_.:-]+$' },
    minItems: 0,
    maxItems: 3,
  });
  assert.deepEqual(useV6.parameters.properties.text, {
    type: 'string',
    minLength: 1,
    maxLength: 160,
  });

  // v5 use definition must remain unchanged (maxItems: 1, no text)
  const useV5 = lifeV5Definition('use');
  assert.equal(useV5.parameters.properties.inputRefs.maxItems, 1);
  assert.equal(Object.hasOwn(useV5.parameters.properties, 'text'), false);

  const base = { targetRef: 'target_1', affordanceRef: 'aff_1' };

  // v6 valid cases
  assert.equal(validV6('use', base), true);
  assert.equal(validV6('use', { ...base, inputRefs: [] }), true);
  assert.equal(validV6('use', { ...base, inputRefs: ['in_1'] }), true);
  assert.equal(validV6('use', { ...base, inputRefs: ['in_1', 'in_2'] }), true);
  assert.equal(validV6('use', { ...base, inputRefs: ['in_1', 'in_2', 'in_3'] }), true);
  assert.equal(validV6('use', { ...base, text: '薄荷茶温温的' }), true);
  assert.equal(validV6('use', { ...base, text: 'a'.repeat(160) }), true);
  assert.equal(validV6('use', { ...base, inputRefs: ['in_1', 'in_2'], text: '夹在书里的便条' }), true);

  // v6 invalid cases
  assert.equal(validV6('use', { ...base, inputRefs: ['in_1', 'in_2', 'in_3', 'in_4'] }), false);
  assert.equal(validV6('use', { ...base, inputRefs: ['bad ref'] }), false);
  assert.equal(validV6('use', { ...base, text: '' }), false);
  assert.equal(validV6('use', { ...base, text: '   ' }), false);
  assert.equal(validV6('use', { ...base, text: '\t\n ' }), false);
  assert.equal(validV6('use', { ...base, text: 'a'.repeat(161) }), false);
  assert.equal(validV6('use', { ...base, text: 'hello\0world' }), false);
  assert.equal(validV6('use', { ...base, text: 123 }), false);
  assert.equal(validV6('use', { ...base, extra: 'nope' }), false);
  assert.equal(validV6('use', { targetRef: 'target_1' }), false);
  assert.equal(validV6('use', null), false);

  // v6 delegates non-use tools to validV5
  assert.equal(validV6('remember', { operation: 'store', kind: 'preference', subject: 'self', value: '喜欢薄荷茶' }), true);
  assert.equal(validV6('recall', { query: '食谱', depth: 'deep' }), true);
  assert.equal(validV6('focus', { targetRef: 'target_1', duration: 10 }), true);

  // v5 actor remains strictly constrained by validV5
  assert.equal(validV5('use', base), true);
  assert.equal(validV5('use', { ...base, inputRefs: ['in_1'] }), true);
  assert.equal(validV5('use', { ...base, inputRefs: ['in_1', 'in_2'] }), false);
  assert.equal(validV5('use', { ...base, text: '便条' }), false);
});

test('R13-13: runtime forward migration ema-tools/5 -> ema-tools/6 succeeds and downgrade 6 -> 5 is rejected', t => {
  const { store, actors } = runtimeFixture(t);
  actors.register({ personaId: 'v5', profile: 'v5 actor', tools: bionicTownTools, catalogVersion: bionicCatalogVersion });
  assert.equal(hasObjectGrant(store.db, 'v5'), true);
  assert.ok(objectGrants(store.db, 'v5').has('use'));

  // Cannot jump directly to ema-tools/6 via rotate without authorizeToolMigration
  assert.throws(
    () => actors.rotate('v5', 1, { enabled: true, tools: ecologyTownTools, catalogVersion: ecologyCatalogVersion }),
    /INVALID_POLICY/,
  );

  // Preview + authorize ema-tools/5 -> ema-tools/6
  const preview = actors.previewToolMigration('v5', 1, {
    enabled: true,
    tools: ecologyTownTools,
    catalogVersion: ecologyCatalogVersion,
  });
  assert.equal(preview.catalogVersion, ecologyCatalogVersion);
  assert.deepEqual(preview.added, []);
  assert.deepEqual(preview.removed, []);
  assert.equal(preview.objectGrant, true);

  assert.equal(actors.authorizeToolMigration('v5', 1, {
    enabled: true,
    tools: ecologyTownTools,
    catalogVersion: ecologyCatalogVersion,
    previewDigest: preview.previewDigest,
  }), true);

  const migrated = actors.person('v5');
  assert.equal(migrated.toolCatalogVersion, ecologyCatalogVersion);
  assert.equal(migrated.toolCatalogDigest, toolCatalogDigest('persona', ecologyCatalogVersion));
  assert.equal(migrated.permissionVersion, 2);
  assert.equal(hasObjectGrant(store.db, 'v5'), true);
  assert.ok(objectGrants(store.db, 'v5').has('use'));
  assert.equal(currentPolicy(migrated).catalogVersion, ecologyCatalogVersion);

  // Rotating within ema-tools/6 succeeds
  assert.equal(actors.rotate('v5', 2, { enabled: false, tools: ecologyTownTools, catalogVersion: ecologyCatalogVersion }), true);
  assert.equal(actors.rotate('v5', 3, { enabled: true, tools: ecologyTownTools, catalogVersion: ecologyCatalogVersion }), true);

  // Downgrade 6 -> 5 rejected via rotate AND via authorizeToolMigration
  assert.throws(
    () => actors.rotate('v5', 4, { enabled: true, tools: bionicTownTools, catalogVersion: bionicCatalogVersion }),
    /INVALID_POLICY/,
  );
  const downgradePreview = actors.previewToolMigration('v5', 4, {
    enabled: true,
    tools: bionicTownTools,
    catalogVersion: bionicCatalogVersion,
  });
  assert.throws(
    () => actors.authorizeToolMigration('v5', 4, {
      enabled: true,
      tools: bionicTownTools,
      catalogVersion: bionicCatalogVersion,
      previewDigest: downgradePreview.previewDigest,
    }),
    /INVALID_POLICY/,
  );
  assert.equal(actors.person('v5').toolCatalogVersion, ecologyCatalogVersion);

  // bindToolSet & toolSetAllows work for ema-tools/6
  const snapV6 = catalogSnapshot([
    ...ecologyTownTools.map(n => lifeV6Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', ecologyCatalogVersion);
  const wake = actors.signal({ personaId: 'v5', sourceId: 's6', contentRef: 'c6', deadline: 5000 });
  actors.confirm(actors.consume(wake));
  const c = actors.claim('v5');
  assert.equal(actors.bindToolSet(c, snapV6), true);
  assert.equal(actors.toolSetAllows(c, snapV6, 'use'), true);
  assert.equal(actors.toolSetAllows(c, snapV6, 'remember'), true);

  // Cannot bind ema-tools/5 snapshot to an ema-tools/6 actor
  const snapV5 = catalogSnapshot([
    ...bionicTownTools.map(n => lifeV5Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', bionicCatalogVersion);
  assert.equal(actors.bindToolSet(c, snapV5), false);
});

test('R13-13: townIdentity & townRoom accept ema-tools/6 while preserving ema-tools/5', t => {
  let ms = Date.UTC(2026, 10, 7);
  const store = openStore({ file: ':memory:', projectId: 'p-id', worldInstanceId: 'seaside-town-1', clock: () => ms });
  t.after(() => store.close());
  const actors = runtime({ ...store, projectId: 'p-id', worldInstanceId: 'seaside-town-1', validReminder: () => true });
  const cleanup = cleanupLedger(store.db);
  const turns = turnControl(store.db, cleanup);
  const joined = [];
  const geography = {
    join: id => joined.push(id),
    displayName: () => {},
    list: () => store.db.prepare(`SELECT p.personaId id, t.name, p.permissionVersion, p.runtimeGeneration, t.version
      FROM town_people t JOIN people p ON p.personaId=t.id WHERE p.enabled=1`).all(),
    person: id => store.db.prepare('SELECT * FROM town_people WHERE id=?').get(id),
  };

  const identityV6 = townIdentity({
    db: store.db,
    now: () => ms,
    core: actors,
    catalogVersion: ecologyCatalogVersion,
    geography,
    cleanup,
    turns,
  });
  identityV6.save('create', { id: 'actor_v6', name: '小六', address: '朋友', profile: '喜欢泡茶', training: '', avatar: '' });

  const identityV5 = townIdentity({
    db: store.db,
    now: () => ms,
    core: actors,
    catalogVersion: bionicCatalogVersion,
    geography,
    cleanup,
    turns,
  });
  identityV5.save('create', { id: 'actor_v5', name: '小五', address: '朋友', profile: '喜欢看书', training: '', avatar: '' });

  assert.deepEqual(joined, ['actor_v6', 'actor_v5']);
  const p6 = actors.person('actor_v6');
  const p5 = actors.person('actor_v5');
  assert.equal(p6.toolCatalogVersion, ecologyCatalogVersion);
  assert.deepEqual(JSON.parse(p6.tools), ecologyTownTools);
  assert.equal(p5.toolCatalogVersion, bionicCatalogVersion);
  assert.deepEqual(JSON.parse(p5.tools), bionicTownTools);

  const room = townRoom({
    db: store.db,
    now: () => ms,
    clock: () => Math.floor(ms / 1000),
    worldInstanceId: 'seaside-town-1',
    core: actors,
    turns,
    geography: {
      list: geography.list,
      locations: () => new Map(),
      place: () => 'kitchen',
      displayName: () => {},
    },
    identity: { person: id => store.db.prepare('SELECT * FROM town_people WHERE id=?').get(id) },
    channels: { shareTarget: () => [], owns: () => false },
    active: () => true,
    available: () => true,
    changed: () => {},
    cleanup,
  });

  assert.equal(room.isChatV4('actor_v6'), true);
  assert.equal(room.isChatV4('actor_v5'), true);
});

test('R13-13: openCore run/context/handle wire ema-tools/6 use validation and keep ema-tools/5 non-regressing', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ema-v6-'));
  const file = join(root, 'core-v6.sqlite');
  let ms = Date.UTC(2026, 10, 7);
  const requests = [];

  const core = openCore({
    file,
    projectId: 'p-core-v6',
    worldInstanceId: 'seaside-town-1',
    clock: () => ms++,
    policy: createPenguinPolicy(),
    bodyRule: 2,
  });
  const db = new DatabaseSync(file);
  t.after(() => {
    db.close();
    core.close();
    rmSync(root, { recursive: true, force: true });
  });

  core.register({ personaId: 'actor_v6', profile: '小六\n喜欢泡茶', tools: [...ecologyTownTools], catalogVersion: ecologyCatalogVersion });
  core.register({ personaId: 'actor_v5', profile: '小五\n喜欢看书', tools: [...bionicTownTools], catalogVersion: bionicCatalogVersion });

  const seedData = structuredClone(seaside);
  seedData.actors = [
    { personaId: 'actor_v6', placeId: 'kitchen' },
    { personaId: 'actor_v5', placeId: 'kitchen' },
  ];
  core.seed(seedData);

  const makeHost = calls => {
    let idx = 0;
    return {
      sdk,
      resolve: () => ({ text: 'initiative', isChatV4: true, bionicMemory: true, identity: { name: '测试', address: '朋友' } }),
      generate: async ({ wire, permit }) => {
        assert.equal(permit(Buffer.byteLength(wire)), true);
        const req = JSON.parse(wire);
        requests.push(req);
        if (idx < calls.length) {
          const [name, args] = calls[idx++];
          return {
            inputUnits: 100,
            outputUnits: 30,
            value: [sdk.toolCall({ name, arguments: JSON.stringify(args), toolCallId: randomUUID() })],
          };
        }
        return { inputUnits: 80, outputUnits: 10, value: [sdk.assistantText('完成')] };
      },
    };
  };

  // v6 actor turn 1: receives v6 use schema, completes observe, rejects blank text / 4 inputRefs via validV6
  const wakeV6a = core.signal({ personaId: 'actor_v6', sourceId: 'turn-v6-a', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV6a));
  const resV6a = await core.run('actor_v6', makeHost([
    ['observe', {}],
    ['use', { targetRef: 't1', affordanceRef: 'a1', text: '   ' }],
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1', 'i2', 'i3', 'i4'] }],
  ]));
  assert.equal(resV6a.outcome, 'completed');

  const v6Req = requests[0];
  const v6UseTool = v6Req.tools.find(tool => tool.name === 'use');
  assert.equal(v6UseTool.parameters.properties.inputRefs.maxItems, 3);
  assert.equal(v6UseTool.parameters.properties.text.maxLength, 160);
  assert.ok(v6Req.tools.some(tool => tool.name === 'remember'));

  const v6CallsA = db.prepare(`SELECT n.state FROM native_calls n JOIN turns t USING(turnId)
    WHERE t.turnId=? ORDER BY n.rowid`).all(resV6a.turnId);
  assert.deepEqual(v6CallsA.map(r => r.state), ['returned', 'INVALID_ARGUMENT', 'INVALID_ARGUMENT']);

  // v6 actor turn 2: valid v6 use (2 inputRefs + text) passes core.handle validV6 gate into dispatch ('pending' before Step 2 world.mjs)
  const wakeV6b = core.signal({ personaId: 'actor_v6', sourceId: 'turn-v6-b', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV6b));
  const resV6b = await core.run('actor_v6', makeHost([
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1', 'i2'], text: '合法便条' }],
  ]));
  const v6CallsB = db.prepare(`SELECT n.state FROM native_calls n JOIN turns t USING(turnId)
    WHERE t.turnId=? ORDER BY n.rowid`).all(resV6b.turnId);
  assert.equal(v6CallsB.length, 1);
  assert.equal(v6CallsB[0].state, 'returned');

  // v5 actor: receives v5 use schema, rejects 2 inputRefs or text, preserves 1 inputRef + remember
  const reqCountBeforeV5 = requests.length;
  const wakeV5 = core.signal({ personaId: 'actor_v5', sourceId: 'turn-v5', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV5));
  const resV5 = await core.run('actor_v5', makeHost([
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1'] }],
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1', 'i2'] }],
    ['use', { targetRef: 't1', affordanceRef: 'a1', text: '不应该通过' }],
    ['remember', { operation: 'store', kind: 'preference', subject: 'self', value: '喜欢旧书' }],
  ]));
  assert.equal(resV5.outcome, 'completed');

  const v5Req = requests[reqCountBeforeV5];
  const v5UseTool = v5Req.tools.find(tool => tool.name === 'use');
  assert.equal(v5UseTool.parameters.properties.inputRefs.maxItems, 1);
  assert.equal(Object.hasOwn(v5UseTool.parameters.properties, 'text'), false);

  const v5Calls = db.prepare(`SELECT n.state FROM native_calls n JOIN turns t USING(turnId)
    WHERE t.personaId='actor_v5' ORDER BY n.rowid`).all();
  assert.deepEqual(v5Calls.map(r => r.state), ['returned', 'INVALID_ARGUMENT', 'INVALID_ARGUMENT', 'returned']);
});
