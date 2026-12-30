// R18-16: synthetic inputs only. Digests stand in for pinned copies, not file checksums.
const bay = {
  id: 'bay', version: '1.0.0', digest: 'bay-a', plot: 'bed', entrance: 'lane',
  objects: [{ id: 'chime', label: '贝壳风铃', use: 'handOver' }],
  space: {
    version: 1, region: 'garden', floor: 0, origin: 'SW', axes: ['east', 'north'],
    unit: 'm', scale: 10, width: 60, height: 40,
    gate: { x: 25, y: 0, w: 10, h: 2 },
    fence: { x: 0, y: 0, w: 25, h: 2, blocks: { walk: true, sight: false, sound: false, handOver: true } },
    lane: { x: 25, y: 2, w: 10, h: 30 },
    stand: { x: 5, y: 10, w: 5, h: 5 },
    bed: { x: 40, y: 10, w: 15, h: 20 },
  },
};
const grow = {
  id: 'grow', version: '1.0.0', digest: 'grow-a', entrance: 'gate',
  objects: [{ id: 'tomato', label: '番茄苗', use: 'inspect' }],
};
const pin = ({ id, version, digest }) => ({ id, version, digest });
const bridge = {
  id: 'bridge', kind: 'adapter', requires: [pin(bay), pin(grow)],
  plot: 'bed', from: 'lane', to: 'gate',
};
const skinPack = id => ({
  id, kind: 'skin', requires: [pin(grow)],
  bindings: [{ target: 'grow.tomato', slot: 'sprite', assetRef: `tomato-${id}` }],
});
export const garden = [bay, grow, bridge, skinPack('coast'), skinPack('summer')];

// Half-open footprints in local integer ticks. No route, hearing or reach simulation.
function checkSpace(space, exact) {
  if (space === undefined) return;
  if (exact !== true || space?.version !== 1) throw Error('exact space v1 required: check capability and version');
  if (space.region !== 'garden' || !Number.isSafeInteger(space.floor) || space.unit !== 'm' ||
      space.origin !== 'SW' || space.axes?.join(',') !== 'east,north') throw Error('invalid local space');
  const { width, height, gate, fence, lane, stand, bed } = space;
  if (![width, height, space.scale].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('invalid bounds');
  const footprints = { gate, lane, fence, stand, bed };
  const checked = [];
  for (const [name, rect] of Object.entries(footprints)) {
    const { x, y, w, h } = rect ?? {};
    if (![x, y, w, h].every(Number.isSafeInteger) || w <= 0 || h <= 0) throw Error(`invalid footprint: ${name}`);
    if (x < 0 || y < 0 || x + w > width || y + h > height) throw Error(`out of bounds: ${name}`);
    for (const other of checked) {
      const r = footprints[other];
      if (x < r.x + r.w && r.x < x + w && y < r.y + r.h && r.y < y + h) throw Error(`overlap: ${other}/${name}`);
    }
    checked.push(name);
  }
  if (gate.y !== 0 || lane.y !== gate.h || lane.x !== gate.x || lane.w !== gate.w) throw Error('disconnected gate and lane');
}

// One reserved plot and one replaceable sprite slot. Only objects feed the scene.
export function preview(packs = garden, { skin, exact = true } = {}) {
  const sources = new Map(packs.map(p => [p.id, p]));
  if (sources.size !== packs.length) throw Error('duplicate package');
  const town = sources.get('bay'), crops = sources.get('grow');
  if (!town) throw Error('missing dependency: bay');
  for (const pack of packs) {
    for (const lock of pack.requires ?? []) {
      const source = sources.get(lock.id);
      if (!source || source.version !== lock.version || source.digest !== lock.digest) throw Error(`dependency mismatch: ${lock.id}`);
    }
  }
  const links = packs.filter(p => p.kind === 'adapter');
  if (links.length > 1) throw Error('exclusive plot already claimed');
  if (crops && !links.length) throw Error('missing adapter');
  if (links.length) {
    const [link] = links;
    if (!crops || ![town, crops].every(p => link.requires?.some(lock => lock.id === p.id))) throw Error('undeclared adapter dependency');
    if (link.plot !== town.plot) throw Error('unknown plot');
    if (link.from !== town.entrance || link.to !== crops.entrance) throw Error('unknown entrance');
  }
  checkSpace(town.space, exact);

  const visible = new Map();
  for (const pack of crops ? [town, crops] : [town]) {
    for (const item of pack.objects) {
      const id = `${pack.id}.${item.id}`;
      if (visible.has(id)) throw Error(`duplicate object: ${id}`);
      if (!['chime', 'tomato'].includes(item.id) || !item.label) throw Error(`invalid object: ${id}`);
      if (!['handOver', 'inspect'].includes(item.use)) throw Error(`unsupported use: ${id}`);
      visible.set(id, { id, label: item.label, place: 'garden', assetRef: item.id });
    }
  }
  const candidates = new Map();
  for (const pack of packs.filter(p => p.kind === 'skin')) {
    for (const binding of pack.bindings) {
      if (binding.target !== 'grow.tomato' || binding.slot !== 'sprite' || !visible.has(binding.target) ||
          !pack.requires?.some(lock => lock.id === 'grow') || binding.assetRef !== `tomato-${pack.id}`) {
        throw Error(`invalid skin binding: ${pack.id}`);
      }
      if (candidates.has(pack.id)) throw Error(`duplicate binding: ${pack.id}`);
      candidates.set(pack.id, binding.assetRef);
    }
  }
  if (skin !== undefined) {
    if (!candidates.has(skin)) throw Error(`unknown skin: ${skin}`);
    visible.get('grow.tomato').assetRef = candidates.get(skin);
  }
  return { objects: [...visible.values()], choices: [...candidates.keys()].sort() };
}
