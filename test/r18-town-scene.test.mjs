import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from '../src/store.mjs';
import { openCore } from '../src/core.mjs';
import { fixturePolicy } from '../src/gate.mjs';
import { townWorld } from '../src/town-world.mjs';
import { worldSeed, SEASIDE_PACK } from '../src/world-pack.mjs';
import { projectTownScene, townSceneSource } from '../src/town-scene.mjs';
import { sdk, tool } from './ab-fixture.mjs';

const worldInstanceId = 'scene-test';
const scope = { worldInstanceId, purpose: 'map', scopeRef: 'view', subject: 'viewer-A', pluginId: 'plugin-B',
  installGeneration: 1, grantGeneration: 1, runGeneration: 1, permissionVersion: 1 };
const actor = { id: 'resident', label: '阿澄' };
const edge = { from: 'study', to: 'terrace' };

// Synthetic map capabilities only. Neither owner access nor a town view is a grant.
function grant(place) {
  return { ...scope,
    places: new Set(['study', 'terrace', 'bedroom']),
    edges: new Map([['study', new Set(['terrace', 'bedroom'])]]),
    actors: new Set(['aa']), positions: new Map([['aa', place]]),
    objects: new Map([['shell', 'study'], ['book', 'bedroom'], ['chair', 'terrace']]) };
}
function access(place = 'study') {
  return { scope, audience: { ...grant(place), actorRefs: new Map([['aa', actor]]) },
    viewer: grant(place), plugin: grant(place) };
}

function fixture(t) {
  const options = { worldInstanceId, projectId: 'test', file: ':memory:', clock: () => 1000 };
  const store = openStore(options);
  const policy = { ...fixturePolicy, textBytes: 16384, outputUnits: 1024, taskBudget: 100000,
    rootBudget: 100000, personaBudget: 100000, worldBudget: 100000, sharedBudget: 100000 };
  const core = openCore({ ...options, store, policy });
  t.after(() => core.close());
  const town = townWorld(store);
  core.advance(100);
  core.register({ personaId: 'aa', tools: ['observe', 'move'], profile: '私人设定' });
  core.seed({ places: worldSeed(SEASIDE_PACK).places,
    actors: [{ personaId: 'aa', name: actor.label, placeId: 'study' }],
    items: [{ id: 'shell', name: '贝壳', placeId: 'study' },
      { id: 'book', name: '私人书', placeId: 'bedroom' }],
    facilities: [{ id: 'chair', name: '木椅', template: 'seat', capacity: 1, placeId: 'terrace' }] });
  core.setPlaceMeta('bedroom', { isPrivate: true });
  const read = () => store.tx(() => ({ worldInstanceId, view: town.view('aa') }));
  const one = sql => store.db.prepare(sql).get();
  return { core, read, one, tx: store.tx };
}

test('R18-10a · real town public view is an upper bound; grants only narrow it and repeated reads never write', t => {
  const { core, read, one } = fixture(t);
  const expected = {
    places: [{ id: 'study', label: '海边小屋 · 书房' }, { id: 'terrace', label: '海景露台' }],
    edges: [edge], objects: [{ id: 'shell', label: '贝壳', place: 'study' },
      { id: 'chair', label: '木椅', place: 'terrace' }], actors: [{ ...actor, place: 'study' }],
  };
  const changes = () => one('SELECT total_changes() n, (SELECT count(*) FROM gate_attempt) attempts');
  const before = changes();
  for (let i = 0; i < 5; i++) assert.deepEqual(projectTownScene(read(), access()), expected);
  assert.deepEqual(changes(), before);
  assert.equal(before.attempts, 0);
  for (const source of ['audience', 'viewer', 'plugin']) {
    const a = access();
    a[source].places.delete('terrace');
    a[source].objects.delete('shell');
    a[source].positions.set('aa', 'terrace');
    assert.deepEqual(projectTownScene(read(), a), { places: [expected.places[0]], edges: [], objects: [], actors: [] });
    a[source].scopeRef = 'old';
    assert.throws(() => projectTownScene(read(), a), /FORBIDDEN/);
  }
  assert.throws(() => projectTownScene(read()), /FORBIDDEN/);
  assert.throws(() => projectTownScene({ ...read(), worldInstanceId: 'other' }, access()), /FORBIDDEN/);
  const a = access();
  a.audience.actorRefs.clear();
  assert.deepEqual(projectTownScene(read(), a).actors, []);
  core.setActorState('aa', { occluded: true });
  assert.deepEqual(projectTownScene(read(), access()).actors, []);
});

test('R18-15 · synthetic SDK choice, real I07 move and self-only I08; two positions never become a motion', async t => {
  const { core, read, one, tx } = fixture(t);
  const first = read();
  assert.deepEqual(projectTownScene(first, access()).actors, [{ ...actor, place: 'study' }]);
  tx(() => core.incoming(core.signal({ personaId: 'aa', sourceId: 'test', contentRef: 'fixture', deadline: 61000 })));
  let result;
  const out = await core.run('aa', { sdk, synthetic: async ({ wire }) => {
    const { input, messages } = JSON.parse(wire);
    const reply = messages?.find(m => m.type === 'tool_call_output');
    if (reply) {
      result = JSON.parse(reply.output);
      return sdk.assistantText('');
    }
    const { destinationRef } = input.scene.destinations.find(p => p.name === '海景露台');
    return tool('move', { destinationRef }, 'walk');
  } });
  assert.equal(out.outcome, 'silent');
  assert.equal(result.status, 'committed');
  const row = one(`SELECT e.fact, o.purpose, o.recipientRef, count(*) OVER () AS deliveries FROM native_calls n
    JOIN world_effects e ON e.receipt_id=n.receiptId JOIN outbox o ON o.eventId=e.event_id WHERE n.callId='walk'`);
  assert.equal(row.deliveries, 1);
  const fact = JSON.parse(row.fact);
  assert.deepEqual([fact.type, fact.visibilityRef, row.purpose, row.recipientRef], ['presence.moved', 'self', 'memory', 'aa']);
  const last = read();
  assert.ok(last.view.watermark.seq > first.view.watermark.seq);
  assert.deepEqual(projectTownScene(last, access()).actors, []);
  const current = projectTownScene(last, access('terrace'));
  assert.deepEqual(current.actors, [{ ...actor, place: 'terrace' }]);
  const hidden = access();
  hidden.plugin.actors.clear();
  assert.deepEqual(projectTownScene(first, hidden), projectTownScene(last, hidden));
  assert.doesNotMatch(JSON.stringify(current), /walk|motion|watermark|receipt|私人|aa/);
});

// Contract-only fixture. There is no timed move producer or map audience ledger yet.
function timed() {
  const move = { ref: 'leg-a', version: 2, ...edge };
  const segment = { ...move, kind: 'ordinary-move', state: 'moving', tick: 103, startedAt: 100, startVersion: 1,
    duration: 6, elapsed: 3, next: 'private', eventId: 'internal' };
  const view = { tick: 103, places: [{ id: 'study', name: '书房', neighbors: ['terrace'] },
    { id: 'terrace', name: '露台', neighbors: [] }], items: [], actors: [{ id: 'aa', segment }] };
  const a = access();
  const start = { ...grant(), kind: 'activity.started', tick: 100, moves: new Map([['aa', { ...move, version: 1 }]]) };
  a.starts = new Map([[move.ref, start]]);
  for (const g of [a.audience, a.viewer, a.plugin]) g.moves = new Map([['aa', { ...move }]]);
  a.audience.moves.get('aa').state = segment.state;
  return { a, view, segment, start, move, read: () => projectTownScene({ worldInstanceId, view }, a) };
}

test('R18-15 · synthetic current leg uses effective seconds, freezes on pause and never declares arrival', () => {
  const { a, view, segment, move, read } = timed();
  const before = structuredClone({ a, view });
  const motion = { ...move, state: 'moving', progress: 0.5, remaining: 3 };
  assert.deepEqual(read().actors, [{ ...actor, motion }]);
  assert.deepEqual({ a, view }, before);
  view.tick = segment.tick = 105;
  segment.state = 'paused';
  assert.deepEqual(read().actors, []); // no matching phase audience yet
  function phase(state, version) {
    Object.assign(segment, { state, version });
    for (const g of [a.audience, a.viewer, a.plugin]) g.moves.get('aa').version = version;
    a.audience.moves.get('aa').state = state;
  }
  phase('paused', 3);
  assert.deepEqual(read().actors, [{ ...actor, motion: { ...motion, version: 3, state: 'paused' } }]);
  view.tick = segment.tick = 108;
  phase('moving', 4);
  segment.elapsed = 6;
  assert.deepEqual(read().actors, [{ ...actor, motion: { ...motion, version: 4, progress: 1, remaining: 0 } }]);
  phase('ended', 5);
  assert.deepEqual(read().actors, []);
});

test('R18-10a · synthetic departure and current grants require actor, action, both ends and this directed edge', () => {
  for (const source of ['start', 'audience', 'viewer', 'plugin']) {
    for (const deny of [g => g.actors.clear(), g => g.moves.clear(), g => g.places.delete('study'),
      g => g.places.delete('terrace'), g => g.edges.clear(), g => { g.moves.get('aa').ref = 'other'; }]) {
      const { a, read, start } = timed();
      deny(source === 'start' ? start : a[source]);
      assert.deepEqual(read().actors, [], source);
    }
  }
  for (const key of ['subject', 'pluginId', 'scopeRef', 'runGeneration', 'installGeneration', 'permissionVersion', 'grantGeneration']) {
    const { start, read } = timed();
    start[key] += 1;
    assert.deepEqual(read().actors, [], key);
  }
  for (const invalidate of [f => f.a.starts.clear(), f => { f.start.kind = 'presence.moved'; },
    f => { f.start.moves.get('aa').version++; }, f => { f.start.tick--; },
    f => { f.start.worldInstanceId = 'other'; }, f => { f.start.purpose = 'self'; },
    f => { f.a.audience.moves.get('aa').version--; }, f => { f.view.actors[0].placeId = 'study'; },
    f => { f.view.places[0].neighbors = []; }, f => { f.segment.kind = 'precise'; },
    f => { f.segment.tick--; }, f => { f.segment.duration = 0; }, f => { delete f.segment.elapsed; }]) {
    const f = timed();
    invalidate(f);
    assert.deepEqual(f.read().actors, []);
  }
});

test('R18-07/10a · scoped six-place town → map port → PNG, no private cursor or stale frame', async t => {
  const {createSceneHost}=await import('../src/scene-port.mjs');
  const {sha256}=await import('../src/world-pack-archive.mjs');
  const {readFileSync}=await import('node:fs');
  const bytes=readFileSync(new URL('../examples/mods/reading-room/assets/characters/classic.png',import.meta.url));
  const lock={format:'image/png',size:bytes.length,sha256:sha256(bytes)};
  const {core,read,one}=fixture(t);
  const all=worldSeed(SEASIDE_PACK).places;
  const grants=access();
  for(const g of [grants.viewer,grants.audience,grants.plugin]) {
    g.places=new Set(all.map(p=>p.id));
    g.edges=new Map(all.map(p=>[p.id,new Set(p.neighbors)]));
  }
  const bindings={actors:new Map([[actor.id,{ref:'portrait',visualRevision:1,place:'study',lock}]])};
  const source=townSceneSource(()=>({...read(),grants,bindings,clock:{rate:1,paused:true}}));
  let screen=null, paints=0, reads=0, changeDuringRead=false;
  const host=createSceneHost({ ...source,
    authority:identity=>({...identity,...scope,canRead:true,visualRevision:1}),
    readAsset:(_scope,ref)=>{
      assert.equal(ref,'portrait'); reads++;
      if(changeDuringRead) grants.viewer.actors.clear();
      return bytes;
    },
    paint:view=>{screen=view;paints++;},clear:()=>{screen=null;},release:()=>{}
  });
  host.register({pluginId:scope.pluginId,version:'1',installGeneration:1,schema:'ema.scene/v1',
    formats:['image/png'],async render(port){
      const frame=await port.scene();
      for(const row of frame.actors) {
        const art=await port.asset(row.assetRef,frame.visualRevision);
        assert.deepEqual(Buffer.from(art.bytes),bytes);
      }
      return frame;
    }});
  const viewport=host.mount(scope.pluginId);
  const changes=()=>one('SELECT total_changes() n, (SELECT count(*) FROM gate_attempt) attempts');
  const before=changes();
  await viewport.present();
  assert.equal(screen.watermark.seq,1);
  assert.deepEqual(new Set(screen.places.map(p=>p.id)),new Set(all.filter(p=>p.id!=='bedroom').map(p=>p.id)));
  assert.equal(screen.actors[0].assetRef,'portrait');
  assert.equal(JSON.stringify(screen).includes('私人'),false);
  await viewport.present();
  assert.equal(screen.watermark.seq,1);
  assert.deepEqual(changes(),before);
  core.setPlaceMeta('bedroom',{isPrivate:false});
  await viewport.present();
  assert.equal(screen.places.length,6);
  assert.equal(screen.watermark.seq,2);
  changeDuringRead=true;
  await assert.rejects(viewport.present(),/unavailable/);
  assert.equal(screen,null);
  assert.equal(paints,3); assert.equal(reads,4);
  host.close();
});
