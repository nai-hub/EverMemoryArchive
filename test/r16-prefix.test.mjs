import test from 'node:test';
import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openCore } from '../src/core.mjs';
import { penguinPolicy } from '../src/gate.mjs';
import { openStore } from '../src/store.mjs';
import { perceptionCatalogVersion, perceptionTownTools } from '../src/tool-catalog.mjs';
import { bindWorldPack } from '../src/world-pack-context.mjs';

const sdk = await import(join(process.env.PENGUIN_LIB ?? join(homedir(), '.penguin/lib'),
  'node_modules/@prismshadow/penguin-core/dist/index.js'));

// Exercise the runtime binding independently of WorldPack parsing and persistence.
const pack = Object.freeze({
  id: 'test.orbit',
  meta: { name: '轨道站', loreSummary: '穹顶隔绝了恒星光。', theme: { surface: 'THEME_ONLY' } },
  environment: { enabled: true, cycleMode: 'perpetual_night', cycleSeconds: 86400,
    lightCurve: [], weatherKinds: [{ kind: 'mist', label: '离子雾' }] },
  catalog: {
    templates: ['workbench'],
    defs: [
      { defId: 'fixture.bench', kind: 'fixture', template: 'workbench', name: '组装台', tags: [], affordances: ['craft'] },
      { defId: 'material.wire', kind: 'material', name: '导线', tags: ['copper', 'wire'], affordances: [] },
    ],
    systemFixtures: [], tagGroups: {},
  },
  recipes: [{ id: 'recipe.chip', name: '芯片', applianceTemplates: ['workbench'], affordance: 'craft',
    requiredTags: ['wire'], outputDefId: 'chip.hidden' }],
  places: [{ id: 'hidden', name: 'UNSEEN_DECK' }], regions: [], sights: [],
  ecology: { spawnPool: [], weatherWeights: { mist: 1 } },
});

function fixture(t, binding) {
  let ms = 1_800_000_000_000;
  const scope = { projectId: 'prefix', worldInstanceId: 'test-world' };
  const store = openStore({ ...scope, file: ':memory:', clock: () => ms++ });
  if (binding) bindWorldPack(store.db, binding);
  const core = openCore({ ...scope, store, policy: penguinPolicy });
  t.after(() => core.close());
  const actors = ['a', 'b'].map(personaId => ({ personaId, placeId: 'hall' }));
  for (const { personaId } of actors) {
    core.register({ personaId, profile: `PROFILE_${personaId}`, tools: [...perceptionTownTools], catalogVersion: perceptionCatalogVersion });
  }
  core.seed({ places: [{ id: 'hall', name: 'LOCAL_HALL' }], actors, items: [] });
  return async (personaId, observe = false) => {
    const prompts = [];
    const wake = core.signal({ personaId, sourceId: `wake-${ms}`, contentRef: 'initiative', deadline: ms + 60000 });
    const ack = core.consume(wake);
    core.confirm(ack);
    const result = await core.run(personaId, {
      sdk, expectedTurn: ack.turnId,
      resolve: () => ({ text: 'initiative', scope: 'public', prior: [], identity: { displayName: personaId } }),
      generate: async ({ wire, permit }) => {
        permit(Buffer.byteLength(wire));
        prompts.push(JSON.parse(wire).systemPrompt);
        const reply = observe && prompts.length === 1
          ? sdk.toolCall({ name: 'observe', arguments: '{}', toolCallId: 'check' }) : sdk.assistantText('好的。');
        return { value: [reply], inputUnits: 100, outputUnits: 20 };
      },
    });
    assert.equal(result.outcome, 'completed');
    assert.equal(prompts.length, observe ? 2 : 1);
    return prompts;
  };
}

const prefix = prompt => prompt.split('\nPROFILE_')[0];

test('R16-02 EO-01: custom world knowledge is static, local to the store and separate from perception', async t => {
  const run = fixture(t, pack);
  const [first, next] = await run('a', true);
  const fixed = prefix(first);
  for (const hint of ['轨道站', pack.meta.loreSummary, 'perpetual_night', '离子雾', 'workbench', '组装台', 'craft', 'copper', 'wire']) {
    assert.ok(fixed.includes(hint), `missing static hint: ${hint}`);
  }
  assert.doesNotMatch(first, /海边小镇|小镇公告栏|灯塔广场|床头灯|coastal|town-bulletin|UNSEEN_DECK|THEME_ONLY|chip\.hidden/);
  assert.doesNotMatch(fixed, /LOCAL_HALL|"observedAt":|PROFILE_/);
  const snapshot = prompt => JSON.parse(prompt.split('\n').at(-1));
  assert.equal(snapshot(first).scene.place.name, 'LOCAL_HALL');
  assert.doesNotMatch(JSON.stringify(snapshot(first)), /轨道站|穹顶隔绝/);
  assert.notEqual(snapshot(first).turnNotice, snapshot(next).turnNotice);
  assert.equal(first.split(',"turnNotice":')[0], next.split(',"turnNotice":')[0]);

  const legacy = fixture(t);
  const preset = fixture(t, Object.freeze({ id: 'preset.seaside' }));
  const original = prefix((await legacy('a'))[0]);
  assert.match(original, /灯塔广场的「小镇公告栏」/);
  assert.equal(prefix((await preset('a'))[0]), original);
  assert.equal(prefix((await run('b'))[0]), fixed);
});
