export function orbitPack() {
  const def = (defId, kind, name, extra) => ({ defId, kind, name, tags: [], salienceTier: 2, affordances: [], ...extra });
  return {
    schema: 'ema.world-pack/v1', id: 'test.orbit', version: '1.0.0',
    meta: { name: '轨道站', loreSummary: '环舱外可见星环。' },
    environment: { enabled: true, cycleMode: 'perpetual_day', weatherKinds: [
      { kind: 'stardust', label: '星尘', wetDeltaPerHour: 0 },
    ] },
    regions: [
      { id: 'inner', name: '内环', allowedNeighbors: ['inner', 'rim'], availableSights: [] },
      { id: 'rim', name: '外环', allowedNeighbors: ['inner', 'rim'], availableSights: ['rings'] },
    ],
    sights: [{ id: 'rings', name: '星环', allowedRegions: ['rim'], focusable: true }],
    places: [
      { id: 'hub', name: '主舱', regionId: 'inner', sheltered: true, connectIds: ['deck'] },
      { id: 'deck', name: '观测台', regionId: 'rim', sheltered: false, connectIds: ['hub'], sightIds: ['rings'] },
    ],
    catalog: {
      templates: ['workbench', 'bulletin', 'lamp'], tagGroups: {},
      defs: [
        def('fixture.bench', 'fixture', '装配台', { template: 'workbench', affordances: ['assemble'] }),
        def('fixture.screen', 'fixture', '通告屏', { template: 'bulletin' }),
        def('fixture.glow', 'fixture', '航标灯', { template: 'lamp' }),
        def('part.alloy', 'material', '合金', { tags: ['alloy'] }), def('part.chip', 'item', '芯片'),
      ],
      systemFixtures: [
        { id: 'screen', defId: 'fixture.screen', name: '通告屏', placeId: 'hub', role: 'bulletin' },
        { id: 'beacon', defId: 'fixture.glow', name: '航标灯', placeId: 'hub', role: 'eternal_lamp', lit: true },
      ],
    },
    entities: [{ id: 'bench', defId: 'fixture.bench', placeId: 'hub' }, { id: 'bar', defId: 'part.alloy', placeId: 'hub' }],
    recipes: [{ id: 'chip', name: '组装芯片', applianceTemplates: ['workbench'], affordance: 'assemble', durationSec: 30,
      minInputs: 1, maxInputs: 1, requiredTags: ['alloy'], outputDefId: 'part.chip', outputPortions: 1 }],
    ecology: { weatherWeights: { stardust: 1 }, spawnPool: [{ defId: 'part.alloy', weight: 1, placeIds: ['deck'], limit: 2 }] },
  };
}
