// R19-05: offline authoring check only. Neither graph is a viewer's access list.
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import manifest from '../examples/resident-lab/seaside-art.json' with {type:'json'};
import seed from '../plugin/workbenches/ema-friends/lib/seaside.json' with {type:'json'};
import descriptor from '../plugin/workbenches/ema-friends/lib/presets/seaside.pack.json' with {type:'json'};
import {SEASIDE_PACK} from '../src/world-pack.mjs';
import {maxTexture, validatePng} from '../src/world-pack-archive.mjs';
import {createCatalogRegistry, ENTITY_DEFAULTS} from '../src/item-catalog.mjs';
import {labWorld} from './resident-lab.mjs';

// The independent sprite brief is indexed in reverse. Only beds share a drawing.
const sprites = {
  window:['casement'], cabinet:['cupboard'], jug:['jug'], bluecup:['cup-blue'], whitecup:['cup-white'],
  sea:['sea'], bench:['terrace-bench'], bed:['attic-bed-1', 'attic-bed-2', 'attic-bed-3'],
  lamp:['bedside-lamp'], desk:['study-desk'], shelf:['study-shelf'], stove:['kitchen-stove'],
  kettle:['tea-kettle'], board:['square-board'], bulletin:['town-bulletin'], beacon:['square-lamp'],
  book:['pool'], carafe:['glass'], bread:['bread'], rice:['rice'], apples:['apple'], bucket:['water'],
  mint:['plant'], seashell:['shell'], journal:['wind']
};

// Only directory entries with local sprite names can be opened. A binding is
// never interpreted as a path and template art carries no location or rights.
function checkFiles(art) {
  const base = new URL('../examples/resident-lab/art/', import.meta.url);
  const names = new Set();
  for (const file of readdirSync(base, {withFileTypes:true})) {
    assert(file.isFile() && /^[a-z][a-z0-9-]*\.png$/.test(file.name), 'local PNG expected');
    const url = new URL(file.name, base);
    assert(statSync(url).size <= maxTexture, `oversize: ${file.name}`);
    validatePng(readFileSync(url));
    names.add(file.name.slice(0, -4));
  }
  const location = {beach:'sand',square:'paving'};
  const places = Object.values(art.places).map(p => location[p.art] ?? p.art);
  const bindings = [art.assets, art.craft, art.labAssets, art.templateFallbacks].flatMap(Object.values);
  for (const name of [...places, ...bindings]) assert(names.has(name), `missing sprite: ${name}`);
  return names.size;
}

function graph(rows, links) {
  const nodes = new Map();
  for (const row of rows) {
    assert(!nodes.has(row.id), `duplicate place: ${row.id}`);
    const neighbors = row[links].toSorted();
    assert.equal(new Set(neighbors).size, neighbors.length, `duplicate neighbor: ${row.id}`);
    nodes.set(row.id, {name:row.name, neighbors});
  }
  const edges = [];
  for (const [id, {neighbors}] of nodes) {
    for (const to of neighbors) {
      assert(id !== to && nodes.get(to)?.neighbors.includes(id), `invalid or one-way edge: ${id} -> ${to}`);
      if (id < to) edges.push(`${id}--${to}`);
    }
  }
  return {nodes, edges:edges.sort()};
}

function diff(preset, lab) {
  return {
    shared:preset.filter(id => lab.includes(id)),
    presetOnly:preset.filter(id => !lab.includes(id)),
    labOnly:lab.filter(id => !preset.includes(id))
  };
}

// No slot, server, role content or on-disk database. Inspect the actual six-place seed.
function readLab() {
  const {store:{db}, core} = labWorld({coast:true, file:':memory:'});
  try {
    const places = db.prepare('SELECT id,name FROM world_places ORDER BY id').all();
    const neighbors = db.prepare('SELECT dst FROM world_edges WHERE src=?');
    const entities = db.prepare('SELECT id,placeId,fixed FROM world_entities ORDER BY id').all();
    return {places:places.map(p => ({...p, neighbors:neighbors.all(p.id).map(e => e.dst)})), entities};
  } finally { core.close(); }
}

export function checkSeasideArt(art = manifest, world = seed, pack = descriptor) {
  assert.equal(pack.id, 'preset.seaside');
  assert.equal(art.packId, pack.id);
  assert.equal(art.version, pack.version);
  const preset = graph(world.places, 'neighbors');
  assert.deepEqual(graph(pack.places, 'connectIds'), preset, 'descriptor vs seed: places');
  const rows = Object.entries(art.places).map(([id, p]) => {
    assert.equal(p.art, id, `place art: ${id}`);
    return {id, name:p.name, neighbors:p.neighbors};
  });
  assert.deepEqual(graph(rows, 'neighbors'), preset, 'manifest vs seed: places');

  const groups = ['objects', 'sights', 'facilities', 'items'];
  const ids = groups.flatMap(key => world[key].map(e => e.id)).sort();
  assert.deepEqual(Object.keys(art.assets).sort(), ids, 'manifest vs seed: asset IDs');
  for (const id of ids) assert.equal(typeof art.assets[id], 'string', `sprite name: ${id}`);
  const reverse = Object.groupBy(ids, id => art.assets[id]);
  assert.deepEqual({...reverse}, sprites, 'sprite bindings');
  const system = pack.catalog.systemFixtures;
  assert.deepEqual(system.map(f => `${f.role}:${f.id}`).sort(), ['bulletin:town-bulletin', 'eternal_lamp:square-lamp']);
  for (const f of system) {
    const entity = world.facilities.find(e => e.id === f.id);
    assert(entity && f.placeId === 'square' && entity.placeId === f.placeId && entity.name === f.name && f.defId === ENTITY_DEFAULTS[f.id] &&
      entity.template === (f.role === 'bulletin' ? 'bulletin' : 'lamp') && entity.state?.lit === f.lit,
      `system fixture: ${f.id}`);
  }

  assert.deepEqual(art.craft,Object.fromEntries(SEASIDE_PACK.seed.craftItems.map(({id})=>[id,id])), 'craft bindings');
  const lab = readLab();
  assert.deepEqual(Object.keys(art.labAssets).sort(),lab.entities.map(e=>e.id), 'lab sprite IDs');
  assert.deepEqual(art.labAssets, {box:'chest', 'coast-bench':'workbench', 'coast-hook':'hook',
    'coast-pool':'tidepool', 'coast-rack':'rack', shell2:'white-shell', shell:'seashell'}, 'lab bindings');
  assert.deepEqual(art.templateFallbacks, {seat:'chair',lamp:'lamp',desk:'desk',cookware_pot:'kettle',shelf:'shelf'}, 'template bindings');
  const templates = createCatalogRegistry(SEASIDE_PACK).fixtureTemplatesList();
  for (const key of Object.keys(art.templateFallbacks)) assert(templates.some(t => t.id === key), `unknown template: ${key}`);
  const pngCount = checkFiles(art);
  const actual = graph(lab.places, 'neighbors');
  const places = diff([...preset.nodes.keys()], [...actual.nodes.keys()]);
  assert.deepEqual(art.labOnly.toSorted(), places.labOnly, 'lab-only places');
  return {
    pack:art.packId, version:art.version, places, pngCount,
    renamed:places.shared.filter(id => preset.nodes.get(id).name !== actual.nodes.get(id).name),
    connections:diff(preset.edges, actual.edges),
    seedCounts:Object.fromEntries(groups.map(key => [key, world[key].length])),
    assetCount:ids.length, spriteCount:Object.keys(reverse).length, spriteSources:reverse,
    systemFixtures:system.map(f => f.id),
    fixed:[...world.facilities, ...world.objects.filter(e => e.fixed)].map(e => e.id),
    // An ID overlap is diagnostic, never a cross-world binding. Sights are not entities.
    entities:diff([...world.objects, ...world.facilities, ...world.items].map(e => e.id), lab.entities.map(e => e.id)),
    labFixed:lab.entities.filter(e => e.fixed).map(({id, placeId}) => ({id, placeId})),
    unmappedCraftItems:SEASIDE_PACK.seed.craftItems.filter(e => !Object.hasOwn(art.craft, e.id))
      .map(({id, placeId, parentId}) => ({id, placeId, parentId})),
    catalogOnlySights:SEASIDE_PACK.sights.filter(s => !world.sights.some(e => e.id === s.id)).map(s => s.id)
  };
}

if (import.meta.main) {
  process.env.HOME = mkdtempSync(join(tmpdir(), 'ema-seaside-art-'));
  console.log(JSON.stringify(checkSeasideArt(), null, 2));
}
