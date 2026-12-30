import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import art from '../examples/resident-lab/seaside-art.json' with {type:'json'};
import seed from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
import descriptor from '../plugin/workbenches/ema-friends/lib/presets/seaside.pack.json' with {type:'json'};
import {checkSeasideArt} from '../scripts/check-seaside-art.mjs';

process.env.HOME = mkdtempSync(join(tmpdir(), 'ema-r19-art-'));

test('R19-05 · six preset places do not imply the six lab places or their routes', () => {
  const report = checkSeasideArt();
  assert.deepEqual(report.places, {
    shared:['terrace', 'beach', 'square'], presetOnly:['study', 'bedroom', 'kitchen'], labOnly:['garden', 'home', 'market']
  });
  assert.deepEqual(report.connections, {
    shared:['beach--square', 'beach--terrace'],
    presetOnly:['bedroom--study', 'kitchen--study', 'kitchen--terrace', 'study--terrace'],
    labOnly:['garden--square', 'home--terrace', 'market--square', 'square--terrace']
  });
  assert.deepEqual(report.entities.shared, ['shell']);
  assert.deepEqual(report.entities.labOnly, ['box', 'coast-bench', 'coast-hook', 'coast-pool', 'coast-rack', 'shell2']);
  assert.deepEqual(report.labFixed.map(e => e.id), ['coast-bench', 'coast-hook', 'coast-pool', 'coast-rack']);
});

test('R19-05 · all seed IDs are covered once, upgrades and catalog-only sights are separate', () => {
  const report = checkSeasideArt();
  assert.deepEqual(report.seedCounts, {objects:5, sights:1, facilities:12, items:9});
  assert.equal(report.assetCount, 27);
  assert.equal(report.spriteCount, 25);
  assert.deepEqual(report.spriteSources.bed, ['attic-bed-1', 'attic-bed-2', 'attic-bed-3']);
  assert.deepEqual(report.systemFixtures.toSorted(), ['square-lamp', 'town-bulletin']);
  assert.equal(report.fixed.length, 14);
  assert.deepEqual(report.unmappedCraftItems, []);
  assert.deepEqual(Object.keys(art.craft), ['cookbook', 'dried-fish', 'seaweed']);
  assert.throws(()=>checkSeasideArt({...art,craft:{}}),/craft bindings/);
  assert.deepEqual(report.catalogOnlySights.toSorted(), ['lighthouse', 'town_view']);
});

test('R19-05 · reject name-based substitutions, duplicate and one-way links, and lab leakage', () => {
  const copy = structuredClone(art);
  copy.places.home = {...copy.places.study, art:'home'};
  delete copy.places.study;
  assert.throws(() => checkSeasideArt(copy), /one-way edge/);
  const pack = structuredClone(descriptor);
  pack.places[0].connectIds.push('terrace');
  assert.throws(() => checkSeasideArt(art, seed, pack), /duplicate neighbor/);
  const shortcut = structuredClone(art);
  shortcut.places.terrace.neighbors.push('square');
  shortcut.places.square.neighbors.push('terrace');
  assert.throws(() => checkSeasideArt(shortcut), /manifest vs seed/);
  assert.throws(() => checkSeasideArt({...art, labOnly:['home', 'market', 'study']}), /lab-only/);
  const wrongImage = structuredClone(art);
  wrongImage.places.study.art = 'home';
  assert.throws(() => checkSeasideArt(wrongImage), /place art/);
});

test('R19-05 · no extra, missing, swapped, or aliased IDs; validate system fixture location', () => {
  const assets = {...art.assets};
  delete assets['cup-blue'];
  assert.throws(() => checkSeasideArt({...art, assets}), /asset IDs/);
  assert.throws(() => checkSeasideArt({...art, assets:{...art.assets, 'coast-pool':'book'}}), /asset IDs/);
  assert.throws(() => checkSeasideArt({...art, assets:{...art.assets, pool:'journal', wind:'book'}}), /sprite bindings/);
  const duplicate = structuredClone(seed);
  duplicate.items.push({...duplicate.items[0]});
  assert.throws(() => checkSeasideArt(art, duplicate), /asset IDs/);
  const pack = structuredClone(descriptor);
  pack.catalog.systemFixtures[0].placeId = 'study';
  assert.throws(() => checkSeasideArt(art, seed, pack), /system fixture/);
});

test('R19-05 · bounded PNG files, distinct lab art and generic template fallback, not real-world IDs', () => {
  assert.equal(checkSeasideArt().pngCount, 67);
  const swap = {...art.labAssets, box:'box'}; // mailbox, not the indoor chest
  assert.throws(() => checkSeasideArt({...art, labAssets:swap}), /lab bindings/);
  const bad = {...art.templateFallbacks, seat:'../bed'};
  assert.throws(() => checkSeasideArt({...art, templateFallbacks:bad}), /template bindings/);
});
