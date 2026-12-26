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
import { lifeV6Definition, lifeV7Definition, lifeV8Definition } from '../src/life-tools.mjs';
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
  bionicTownTools,
  ecologyTownTools,
  culinaryTownTools,
  perceptionTownTools,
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

test('15-M1: runtime forward migration ema-tools/7 -> ema-tools/8 succeeds and downgrade 8 -> 7/6/5/1 is rejected', t => {
  const { store, actors } = runtimeFixture(t);
  actors.register({ personaId: 'v7', profile: '小七', tools: [...culinaryTownTools], catalogVersion: culinaryCatalogVersion });
  assert.equal(actors.person('v7').toolCatalogVersion, culinaryCatalogVersion);

  assert.throws(
    () => actors.rotate('v7', 1, { enabled: true, tools: perceptionTownTools, catalogVersion: perceptionCatalogVersion }),
    /INVALID_POLICY/,
  );

  const preview = actors.previewToolMigration('v7', 1, {
    enabled: true,
    tools: perceptionTownTools,
    catalogVersion: perceptionCatalogVersion,
  });
  assert.equal(preview.catalogVersion, perceptionCatalogVersion);
  assert.equal(preview.objectGrant, true);

  assert.equal(actors.authorizeToolMigration('v7', 1, {
    enabled: true,
    tools: perceptionTownTools,
    catalogVersion: perceptionCatalogVersion,
    previewDigest: preview.previewDigest,
  }), true);

  const migrated = actors.person('v7');
  assert.equal(migrated.toolCatalogVersion, perceptionCatalogVersion);
  assert.equal(migrated.toolCatalogDigest, toolCatalogDigest('persona', perceptionCatalogVersion));
  assert.equal(migrated.permissionVersion, 2);
  assert.equal(migrated.runtimeGeneration, 2);
  assert.equal(currentPolicy(migrated).catalogVersion, perceptionCatalogVersion);
  assert.equal(hasObjectGrant(store.db, 'v7'), true);
  assert.equal(objectGrants(store.db, 'v7').has('observe'), true);

  assert.equal(actors.rotate('v7', 2, { enabled: false, tools: perceptionTownTools, catalogVersion: perceptionCatalogVersion }), true);
  assert.equal(actors.rotate('v7', 3, { enabled: true, tools: perceptionTownTools, catalogVersion: perceptionCatalogVersion }), true);

  assert.throws(
    () => actors.rotate('v7', 4, { enabled: true, tools: culinaryTownTools, catalogVersion: culinaryCatalogVersion }),
    /INVALID_POLICY/,
  );

  for (const [targetVersion, targetTools] of [
    [culinaryCatalogVersion, culinaryTownTools],
    [ecologyCatalogVersion, ecologyTownTools],
    [bionicCatalogVersion, bionicTownTools],
    [toolCatalogVersion, ['observe', 'use']],
  ]) {
    const downPreview = actors.previewToolMigration('v7', 4, {
      enabled: true,
      tools: targetTools,
      catalogVersion: targetVersion,
    });
    assert.throws(
      () => actors.authorizeToolMigration('v7', 4, {
        enabled: true,
        tools: targetTools,
        catalogVersion: targetVersion,
        previewDigest: downPreview.previewDigest,
      }),
      /INVALID_POLICY/,
    );
  }
  assert.equal(actors.person('v7').toolCatalogVersion, perceptionCatalogVersion);

  const wakeId = actors.signal({ personaId: 'v7', sourceId: 'w-v8', contentRef: 'initiative', deadline: 5000 });
  actors.confirm(actors.consume(wakeId));
  const c = actors.claim('v7');
  const snapV8 = catalogSnapshot([
    ...perceptionTownTools.map(n => lifeV8Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', perceptionCatalogVersion);
  assert.equal(actors.bindToolSet(c, snapV8), true);
  assert.equal(actors.toolSetAllows(c, snapV8, 'observe'), true);
  assert.equal(actors.toolSetAllows(c, snapV8, 'inspect'), true);

  const snapV7 = catalogSnapshot([
    ...culinaryTownTools.map(n => lifeV7Definition(n)),
    chatTools.readRoom,
    chatTools.readChat,
    chatTools.sendChat,
  ], 'persona', culinaryCatalogVersion);
  assert.equal(actors.bindToolSet(c, snapV7), false);
});

test('15-M1: townIdentity, townRoom, and openCore wire ema-tools/8 validV8, basePrompt hints, and EO-01 prefix while keeping v7 non-regressing', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ema-v8-'));
  const file = join(root, 'core-v8.sqlite');
  let ms = Date.UTC(2026, 10, 7);
  const requests = [];

  const core = openCore({
    file,
    projectId: 'p-core-v8',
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

  // Verify townIdentity & townRoom accept ema-tools/8 in an isolated store
  {
    const idStore = openStore({ file: ':memory:', projectId: 'p-id-v8', worldInstanceId: 'seaside-town-1', clock: () => ms });
    t.after(() => idStore.close());
    const idActors = runtime({ ...idStore, projectId: 'p-id-v8', worldInstanceId: 'seaside-town-1', validReminder: () => true });
    const idCleanup = cleanupLedger(idStore.db);
    const idTurns = turnControl(idStore.db, idCleanup);
    const idGeo = {
      join: () => {},
      displayName: () => {},
      list: () => idStore.db.prepare(`SELECT p.personaId id, t.name, p.permissionVersion, p.runtimeGeneration, t.version
        FROM town_people t JOIN people p ON p.personaId=t.id WHERE p.enabled=1`).all(),
      person: id => idStore.db.prepare('SELECT * FROM town_people WHERE id=?').get(id),
    };
    const identityV8 = townIdentity({
      db: idStore.db, now: () => ms, core: idActors, catalogVersion: perceptionCatalogVersion, geography: idGeo, cleanup: idCleanup, turns: idTurns,
    });
    identityV8.save('create', { id: 'actor_v8', name: '小八', address: '朋友', profile: '喜欢观察海边', training: '', avatar: '' });
    assert.equal(idActors.person('actor_v8').toolCatalogVersion, perceptionCatalogVersion);
    assert.deepEqual(JSON.parse(idActors.person('actor_v8').tools), perceptionTownTools);
    const idRoom = townRoom({
      db: idStore.db, now: () => ms, clock: () => Math.floor(ms / 1000), worldInstanceId: 'seaside-town-1',
      core: idActors, turns: idTurns, geography: { list: idGeo.list, locations: () => new Map(), place: () => 'kitchen', displayName: () => {} },
      identity: { person: id => idStore.db.prepare('SELECT * FROM town_people WHERE id=?').get(id) },
      channels: { shareTarget: () => [], owns: () => false }, active: () => true, available: () => true, changed: () => {}, cleanup: idCleanup,
    });
    assert.equal(idRoom.isChatV4('actor_v8'), true);
  }

  core.register({ personaId: 'actor_v8', profile: '小八\n喜欢观察海边', tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });
  core.register({ personaId: 'actor_v7', profile: '小七\n喜欢做料理', tools: [...culinaryTownTools], catalogVersion: culinaryCatalogVersion });
  const seedData = structuredClone(seaside);
  seedData.actors = [
    { personaId: 'actor_v8', placeId: 'kitchen' },
    { personaId: 'actor_v7', placeId: 'kitchen' },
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

  const wakeV8a = core.signal({ personaId: 'actor_v8', sourceId: 'turn-v8-a', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV8a));
  const resV8a = await core.run('actor_v8', makeHost([
    ['observe', {}],
    ['observe', { focus: '草莓' }],
    ['inspect', { targetRef: 't1', category: '草莓' }],
  ]));
  assert.equal(resV8a.outcome, 'completed');

  const v8Req0 = requests[0];
  const v8Req1 = requests[1];
  const obsTool = v8Req0.tools.find(t => t.name === 'observe');
  const insTool = v8Req0.tools.find(t => t.name === 'inspect');
  const putTool = v8Req0.tools.find(t => t.name === 'put');
  assert.ok(obsTool.parameters.properties.focus);
  assert.ok(obsTool.parameters.properties.containerRef);
  assert.ok(insTool.parameters.properties.category);
  assert.ok(insTool.parameters.properties.pageRef);
  assert.match(putTool.description, /destinationRef/);
  assert.ok(v8Req0.systemPrompt.includes('连续往同一容器/地点 put 物品时，勿同轮并发多次 put，应逐一使用回执中刷新后的 destinationRef。'));
  assert.match(v8Req0.systemPrompt, /say 是现场发言.*targetRef 指向当前可见同伴.*现场听众与聊天室成员不同.*不代表对方听清或回应/);
  assert.match(v8Req0.systemPrompt, /sendChat 可向获准会话发送消息/);
  assert.doesNotMatch(v8Req0.systemPrompt, /请直接用 say|不要再去公开聊天室/);

  const staticPrefix0 = v8Req0.systemPrompt.slice(0, v8Req0.systemPrompt.lastIndexOf('\n'));
  const staticPrefix1 = v8Req1.systemPrompt.slice(0, v8Req1.systemPrompt.lastIndexOf('\n'));
  assert.equal(staticPrefix0, staticPrefix1);

  const v8CallsA = db.prepare(`SELECT n.state FROM native_calls n WHERE n.turnId=? ORDER BY n.rowid`).all(resV8a.turnId);
  assert.deepEqual(v8CallsA.map(r => r.state), ['returned', 'NOT_AVAILABLE', 'NOT_AVAILABLE']);

  // Turn 2: valid v8 observe(focus) & inspect(category) pass core.handle validV8 gate into dispatch
  const wakeV8b = core.signal({ personaId: 'actor_v8', sourceId: 'turn-v8-b', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV8b));
  const resV8b = await core.run('actor_v8', makeHost([
    ['observe', { focus: 'ingredients' }],
    ['inspect', { targetRef: 't1', category: 'books' }],
  ]));
  const v8CallsB = db.prepare(`SELECT n.state FROM native_calls n WHERE n.turnId=? ORDER BY n.rowid`).all(resV8b.turnId);
  assert.ok(v8CallsB.length >= 1);
  assert.notEqual(v8CallsB[0].state, 'NOT_AVAILABLE');

  // v7 actor still rejects observe({ focus: 'ingredients' })
  const reqIdxV7 = requests.length;
  const wakeV7 = core.signal({ personaId: 'actor_v7', sourceId: 'turn-v7', contentRef: 'initiative', deadline: ms + 600_000 });
  core.confirm(core.consume(wakeV7));
  const resV7 = await core.run('actor_v7', makeHost([['observe', { focus: 'ingredients' }]]));
  assert.equal(resV7.outcome, 'completed');
  assert.equal(requests[reqIdxV7].tools.find(t => t.name === 'observe').parameters.properties.focus, undefined);
  const v7Calls = db.prepare(`SELECT n.state FROM native_calls n WHERE n.turnId=? ORDER BY n.rowid`).all(resV7.turnId);
  assert.deepEqual(v7Calls.map(r => r.state), ['NOT_AVAILABLE']);
});
