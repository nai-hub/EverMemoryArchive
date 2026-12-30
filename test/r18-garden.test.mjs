import test from 'node:test';
import assert from 'node:assert/strict';
import { garden, preview } from '../examples/scene-lab/garden.mjs';

const chime = { id: 'bay.chime', label: '贝壳风铃', place: 'garden', assetRef: 'chime' };
const tomato = { id: 'grow.tomato', label: '番茄苗', place: 'garden', assetRef: 'tomato' };

test('R18-16 · town alone, linked garden and no skins; preview does not edit the inputs', () => {
  const before = structuredClone(garden);
  const [town, crops, link] = garden;
  assert.deepEqual(preview([town]).objects, [chime]);
  assert.deepEqual(preview([town, crops, link]).objects, [chime, tomato]);
  assert.deepEqual(preview(), { objects: [chime, tomato], choices: ['coast', 'summer'] });
  assert.deepEqual(garden, before);
});

test('R18-16 · equal sprite candidates keep the default until chosen, independent of load order', () => {
  for (const packs of [garden, garden.toReversed()]) {
    assert.deepEqual(preview(packs), preview());
    for (const skin of ['coast', 'summer']) {
      assert.deepEqual(preview(packs, { skin }).objects, [chime, { ...tomato, assetRef: `tomato-${skin}` }]);
    }
    assert.throws(() => preview(packs, { skin: 'missing' }), /skin/);
  }
  const packs = structuredClone(garden);
  const { bindings } = packs.at(-1);
  const original = bindings[0];
  for (const patch of [{ target: 'bay.chime' }, { slot: 'other' }, { assetRef: '' }]) {
    bindings[0] = { ...original, ...patch };
    assert.throws(() => preview(packs), /binding/);
  }
  bindings[0] = original;
  bindings.push({ ...original });
  assert.throws(() => preview(packs), /duplicate binding/);
});

test('R18-16 · same local name and label do not merge, misbind or overwrite a definition', () => {
  const packs = structuredClone(garden);
  const [town, crops] = packs;
  town.objects.push({ ...crops.objects[0] });
  const twins = preview(packs, { skin: 'coast' }).objects.filter(o => o.label === tomato.label);
  assert.deepEqual(twins, [{ ...tomato, id: 'bay.tomato' }, { ...tomato, assetRef: 'tomato-coast' }]);
  town.objects.push({ ...crops.objects[0] });
  assert.throws(() => preview(packs), /duplicate object/);
});

test('R18-16 · no partial combination with missing or changed sources, bad mapping or unknown use', () => {
  const [town, crops, link, coast] = garden;
  assert.throws(() => preview([town, link]), /dependency/);
  assert.throws(() => preview([town, coast]), /dependency/);
  assert.throws(() => preview([town, crops]), /adapter/);
  assert.throws(() => preview([town, crops, { ...link, requires: [] }]), /dependency/);
  for (const change of [{ version: '2.0.0' }, { digest: 'other' }]) {
    assert.throws(() => preview([town, { ...crops, ...change }, link]), /dependency/);
  }
  assert.throws(() => preview([town, crops, link, { ...link, id: 'second' }]), /plot/);
  for (const field of ['plot', 'from', 'to']) {
    assert.throws(() => preview([town, crops, { ...link, [field]: 'missing' }]), /plot|entrance/);
  }
  const bad = structuredClone(garden);
  bad[1].objects[0].id = 'unknown';
  assert.throws(() => preview(bad.slice(0, 3)), /object/);
  bad[1].objects[0].id = 'tomato';
  bad[1].objects[0].use = 'autoHarvest';
  assert.throws(() => preview(bad), /use/);
});

test('R18-16 · ordinary place needs no coordinates; a declared precise area cannot silently downgrade', () => {
  const packs = structuredClone(garden);
  assert.throws(() => preview(packs, { exact: false }), /exact/);
  packs[0].space.version = 2;
  assert.throws(() => preview(packs), /version/);
  packs[0].space.version = 1;
  delete packs[0].space.floor;
  assert.throws(() => preview(packs), /space/);
  delete packs[0].space;
  assert.deepEqual(preview(packs, { exact: false }), preview());
});

test('R18-16 · fixed-point footprints reject fractions, overhangs, occupied ground and blocked access', () => {
  const packs = structuredClone(garden);
  const space = packs[0].space;
  const { bed, gate, lane, stand } = space;
  space.lane = { ...lane, y: lane.y + 1 };
  assert.throws(() => preview(packs), /disconnected/);
  space.lane = lane;
  for (const [patch, reason] of [
    [{ x: 0.5 }, /footprint/], [{ x: space.width - 1 }, /bounds/],
    [{ x: stand.x, y: stand.y }, /overlap/], [{ x: lane.x, y: lane.y }, /lane/],
    [{ x: gate.x - bed.w + 1, y: gate.y }, /gate/],
  ]) {
    space.bed = { ...bed, ...patch };
    assert.throws(() => preview(packs), reason);
  }
});
