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
import { lifeV6Definition, lifeV7Definition } from '../src/life-tools.mjs';
import { chatTools } from '../src/conversation-tools.mjs';
import {
  toolCatalogVersion,
  lifeCatalogVersion,
  sceneCatalogVersion,
  chatCatalogVersion,
  bionicCatalogVersion,
  ecologyCatalogVersion,
  culinaryCatalogVersion,
  bionicTownTools,
  ecologyTownTools,
  culinaryTownTools,
  toolCatalogDigest,
  catalogSnapshot,
  currentPolicy,
  objectGrants,
  hasObjectGrant,
} from '../src/tool-catalog.mjs';
import seaside from '../plugin/workbenches/ema-friends/lib/seaside.json' with { type: 'json' };

const sdk = await import(join(
  process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js',
));

function runtimeFixture(t) {
  let ms = 1000;
  const store = openStore({ file: ':memory:', projectId: 'p-v7', worldInstanceId: 'w-v7', clock: () => ms });
  t.after(() => store.close());
  const actors = runtime({ ...store, projectId: 'p-v7', worldInstanceId: 'w-v7', validReminder: () => true });
  return { store, actors, tick: v => { ms = v; } };
}

test('14-M4-A: runtime forward migration ema-tools/6 -> ema-tools/7 succeeds and downgrade 7 -> 6/5 is rejected', t => {
  const { store, actors } = runtimeFixture(t);
  actors.register({ personaId: 'v6', profile: '小六', tools: [...ecologyTownTools], catalogVersion: ecologyCatalogVersion });
  assert.equal(actors.person('v6').toolCatalogVersion, ecologyCatalogVersion);

  // Cannot jump directly to ema-tools/7 via rotate without authorizeToolMigration
  assert.throws(
    () => actors.rotate('v6', 1, { enabled: true, tools: culinaryTownTools, catalogVersion: culinaryCatalogVersion }),
    /INVALID_POLICY/,
  );

  // Preview + authorize ema-tools/6 -> ema-tools/7
  const preview = actors.previewToolMigration('v6', 1, {
    enabled: true,
    tools: culinaryTownTools,
    catalogVersion: culinaryCatalogVersion,
  });
  assert.equal(preview.catalogVersion, culinaryCatalogVersion);
  assert.deepEqual(preview.added, []);
  assert.deepEqual(preview.removed, []);
  assert.equal(preview.objectGrant, true);

  assert.equal(actors.authorizeToolMigration('v6', 1, {
    enabled: true,
    tools: culinaryTownTools,
    catalogVersion: culinaryCatalogVersion,
    previewDigest: preview.previewDigest,
  }), true);

  const migrated = actors.person('v6');
  assert.equal(migrated.toolCatalogVersion, culinaryCatalogVersion);
  assert.equal(migrated.toolCatalogDigest, toolCatalogDigest('persona', culinaryCatalogVersion));
  assert.equal(migrated.permissionVersion, 2);
  assert.equal(migrated.runtimeGeneration, 2);
  assert.equal(currentPolicy(migrated).catalogVersion, culinaryCatalogVersion);
  assert.equal(hasObjectGrant(store.db, 'v6'), true);
  assert.equal(objectGrants(store.db, 'v6').has('use'), true);

  // Rotating within ema-tools/7 succeeds
  assert.equal(actors.rotate('v6', 2, { enabled: false, tools: culinaryTownTools, catalogVersion: culinaryCatalogVersion }), true);
  assert.equal(actors.rotate('v6', 3, { enabled: true, tools: culinaryTownTools, catalogVersion: culinaryCatalogVersion }), true);

  // Rotating backward from ema-tools/7 to ema-tools/6 is rejected
  assert.throws(
    () => actors.rotate('v6', 4, { enabled: true, tools: ecologyTownTools, catalogVersion: ecologyCatalogVersion }),
    /INVALID_POLICY/,
  );

  // Downgrade via authorizeToolMigration (7 -> 6, 7 -> 5, 7 -> 1) is rejected
  for (const [targetVersion, targetTools] of [
    [ecologyCatalogVersion, ecologyTownTools],
    [bionicCatalogVersion, bionicTownTools],
    [toolCatalogVersion, ['observe', 'use']],
  ]) {
    const downPreview = actors.previewToolMigration('v6', 4, {
      enabled: true,
      tools: targetTools,
      catalogVersion: targetVersion,
    });
    assert.throws(
      () => actors.authorizeToolMigration('v6', 4, {
        enabled: true,
        tools: targetTools,
        catalogVersion: targetVersion,
        previewDigest: downPreview.previewDigest,
      }),
      /INVALID_POLICY/,
    );
  }
  assert.equal(actors.person('v6').toolCatalogVersion, culinaryCatalogVersion);

  // bindToolSet & toolSetAllows work for ema-tools/7
  const wakeId = actors.signal({ personaId: 'v6', sourceId: 'w-v7', contentRef: 'initiative', deadline: 5000 });
  actors.confirm(actors.consume(wakeId));
  const c = actors.claim('v6');
  const snapV7 = catalogSnapshot([
    ...culinaryTownTools.map(n => lifeV7Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', culinaryCatalogVersion);
  assert.equal(actors.bindToolSet(c, snapV7), true);
  assert.equal(actors.toolSetAllows(c, snapV7, 'use'), true);
  assert.equal(actors.toolSetAllows(c, snapV7, 'remember'), true);

  // Cannot bind ema-tools/6 snapshot to an ema-tools/7 actor
  const snapV6 = catalogSnapshot([
    ...ecologyTownTools.map(n => lifeV6Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', ecologyCatalogVersion);
  assert.equal(actors.bindToolSet(c, snapV6), false);
});

test('14-M4-A: townIdentity & townRoom accept ema-tools/7 while preserving default lifeCatalogVersion and ema-tools/6', t => {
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

  const identityV7 = townIdentity({
    db: store.db,
    now: () => ms,
    core: actors,
    catalogVersion: culinaryCatalogVersion,
    geography,
    cleanup,
    turns,
  });
  identityV7.save('create', { id: 'actor_v7', name: '小七', address: '朋友', profile: '喜欢炖菜和煮茶', training: '', avatar: '' });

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

  // Default catalogVersion still remains lifeCatalogVersion for backward compatibility
  const identityDefault = townIdentity({
    db: store.db,
    now: () => ms,
    core: actors,
    geography,
    cleanup,
    turns,
  });
  identityDefault.save('create', { id: 'actor_def', name: '小二', address: '朋友', profile: '喜欢散步', training: '', avatar: '' });

  assert.deepEqual(joined, ['actor_v7', 'actor_v6', 'actor_def']);
  const p7 = actors.person('actor_v7');
  const p6 = actors.person('actor_v6');
  const pDef = actors.person('actor_def');
  assert.equal(p7.toolCatalogVersion, culinaryCatalogVersion);
  assert.deepEqual(JSON.parse(p7.tools), culinaryTownTools);
  assert.equal(p6.toolCatalogVersion, ecologyCatalogVersion);
  assert.equal(pDef.toolCatalogVersion, lifeCatalogVersion);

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

  assert.equal(room.isChatV4('actor_v7'), true);
  assert.equal(room.isChatV4('actor_v6'), true);
  assert.equal(room.isChatV4('actor_def'), false);
});

test('14-M4-A: openCore wires ema-tools/7 validV7 (0..5 valid, 6 rejected), inherits EO-01/14-M2 compaction, and keeps v6 non-regressing', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ema-v7-'));
  const file = join(root, 'core-v7.sqlite');
  let ms = Date.UTC(2026, 10, 7);
  const requests = [];

  const core = openCore({
    file,
    projectId: 'p-core-v7',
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

  core.register({ personaId: 'actor_v7', profile: '小七\n喜欢做海鲜烩饭', tools: [...culinaryTownTools], catalogVersion: culinaryCatalogVersion });
  core.register({ personaId: 'actor_v6', profile: '小六\n喜欢泡茶', tools: [...ecologyTownTools], catalogVersion: ecologyCatalogVersion });

  const seedData = structuredClone(seaside);
  seedData.actors = [
    { personaId: 'actor_v7', placeId: 'kitchen' },
    { personaId: 'actor_v6', placeId: 'kitchen' },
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

  // v7 actor turn 1: receives v7 use schema (maxItems: 5), inherits 14-M1/M2 promptCompact (no memories/selfCognitions) & EO-01 prefix
  const wakeV7a = core.signal({ personaId: 'actor_v7', sourceId: 'turn-v7-a', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV7a));
  const resV7a = await core.run('actor_v7', makeHost([
    ['observe', {}],
    ['use', { targetRef: 't1', affordanceRef: 'a1', text: '   ' }],
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1', 'i2', 'i3', 'i4', 'i5', 'i6'] }],
  ]));
  assert.equal(resV7a.outcome, 'completed');

  const v7Req0 = requests[0];
  const v7Req1 = requests[1];
  const v7UseTool = v7Req0.tools.find(tool => tool.name === 'use');
  assert.equal(v7UseTool.parameters.properties.inputRefs.maxItems, 5);
  assert.equal(v7UseTool.parameters.properties.text.maxLength, 160);
  assert.ok(v7Req0.tools.some(tool => tool.name === 'remember'));

  // 14-M1/M2 compaction & EO-01 static prefix check on ema-tools/7
  const snapV7 = JSON.parse(v7Req0.systemPrompt.split('\n').at(-1));
  assert.equal(Object.hasOwn(snapV7, 'memories'), false);
  assert.equal(Object.hasOwn(snapV7.memoryCues, 'selfCognitions'), false);
  assert.equal(Object.hasOwn(snapV7.memoryCues, 'recentLife'), false);
  const staticPrefix0 = v7Req0.systemPrompt.slice(0, v7Req0.systemPrompt.lastIndexOf('\n'));
  const staticPrefix1 = v7Req1.systemPrompt.slice(0, v7Req1.systemPrompt.lastIndexOf('\n'));
  assert.equal(staticPrefix0, staticPrefix1);

  const v7CallsA = db.prepare(`SELECT n.state FROM native_calls n JOIN turns t USING(turnId)
    WHERE t.turnId=? ORDER BY n.rowid`).all(resV7a.turnId);
  assert.deepEqual(v7CallsA.map(r => r.state), ['returned', 'NOT_AVAILABLE', 'NOT_AVAILABLE']);

  // v7 actor turn 2: valid v7 use with 5 inputRefs passes core.handle validV7 gate into dispatch
  const wakeV7b = core.signal({ personaId: 'actor_v7', sourceId: 'turn-v7-b', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV7b));
  const resV7b = await core.run('actor_v7', makeHost([
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1', 'i2', 'i3', 'i4', 'i5'] }],
  ]));
  const v7CallsB = db.prepare(`SELECT n.state FROM native_calls n JOIN turns t USING(turnId)
    WHERE t.turnId=? ORDER BY n.rowid`).all(resV7b.turnId);
  assert.equal(v7CallsB.length, 1);
  assert.notEqual(v7CallsB[0].state, 'NOT_AVAILABLE');

  // v6 actor: still receives maxItems: 3 and rejects 4 inputRefs
  const reqCountBeforeV6 = requests.length;
  const wakeV6 = core.signal({ personaId: 'actor_v6', sourceId: 'turn-v6', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV6));
  const resV6 = await core.run('actor_v6', makeHost([
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1', 'i2', 'i3'] }],
    ['use', { targetRef: 't1', affordanceRef: 'a1', inputRefs: ['i1', 'i2', 'i3', 'i4'] }],
  ]));
  assert.equal(resV6.outcome, 'completed');

  const v6Req = requests[reqCountBeforeV6];
  const v6UseTool = v6Req.tools.find(tool => tool.name === 'use');
  assert.equal(v6UseTool.parameters.properties.inputRefs.maxItems, 3);
  const v6Calls = db.prepare(`SELECT n.state FROM native_calls n JOIN turns t USING(turnId)
    WHERE t.turnId=? ORDER BY n.rowid`).all(resV6.turnId);
  assert.equal(v6Calls.length, 2);
  assert.notEqual(v6Calls[0].state, 'NOT_AVAILABLE');
  assert.equal(v6Calls[1].state, 'NOT_AVAILABLE');
});
