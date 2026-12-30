import { worldText } from './world.mjs';
import { digest } from './runtime.mjs';

// Compare the host's map binding, not the skin: a reskin cannot grant a new route.
const binding = ['purpose', 'worldInstanceId', 'scopeRef', 'subject', 'pluginId',
  'installGeneration', 'grantGeneration', 'runGeneration', 'permissionVersion'];
const nonnegative = n => Number.isSafeInteger(n) && n >= 0;
const permitsEdge = (grant, from, to) => grant.places?.has(from) && grant.places.has(to) &&
  grant.edges?.get(from)?.has(to);

// Only a current kernel leg, never presence.moved, an appointment or two positions.
// elapsed is effective world time at tick, already net of pauses. No clock advance here.
function ordinaryMotion(id, leg, tick, edges, current, start) {
  if (leg?.kind !== 'ordinary-move' || !['moving', 'paused'].includes(leg.state)) return;
  const { ref, version, from, to, state, duration, elapsed, startedAt } = leg;
  if (!worldText(ref) || ![version, tick, startedAt, duration, elapsed].every(nonnegative) ||
      leg.tick !== tick || duration === 0 || elapsed > duration || elapsed > tick - startedAt ||
      !edges.some(edge => edge.from === from && edge.to === to)) return;

  // A start record is the frozen map ceiling for this viewer/plugin pair at departure.
  // A later, broader audience cannot supply missing start evidence.
  if (start.kind !== 'activity.started' || start.tick !== startedAt || !nonnegative(leg.startVersion) ||
      leg.startVersion > version) return;
  function permitsMove(grant, revision) {
    const move = grant.moves?.get(id);
    return grant.actors?.has(id) && permitsEdge(grant, from, to) && move?.ref === ref &&
      move.from === from && move.to === to && move.version === revision;
  }
  if (!permitsMove(start, leg.startVersion) || !current.every(g => permitsMove(g, version))) return;
  return { ref, version, from, to, state, progress: elapsed / duration, remaining: duration - elapsed };
}

// Internal I08/I11 projection, not an authorization endpoint. The host supplies a
// consistent townWorld.view()/emptyMap() and independently verified map grants.
// Each grant carries the readScene scope fields, places/actors Sets, directed
// edges Map<from, Set<to>>, objects/positions Map<id, place> and optional moves
// Map<personaId, {ref, version, from, to}>. The current I08 audience also binds
// move.state and public actorRefs. starts maps each leg ref to its frozen grant.
// Map details require all three grants. Never copy view.watermark or a raw
// activity row: they can include private/global changes and internal IDs.
export function projectTownScene({ worldInstanceId, view }, access) {
  const { scope, audience, viewer, plugin, starts } = access ?? {};
  const current = [audience, viewer, plugin];
  const matches = grant => binding.every(k => scope[k] != null && grant?.[k] === scope[k]);
  if (scope?.purpose !== 'map' || scope.worldInstanceId !== worldInstanceId || !current.every(matches)) {
    throw Error('FORBIDDEN');
  }

  const places = [], edges = [], objects = [], actors = [];
  const details = current.every(g => g.details === true);
  const visible = new Set();
  for (const { id, name, light, sheltered } of view.places) {
    if (!worldText(id) || !worldText(name) || !current.every(g => g.places?.has(id))) continue;
    visible.add(id);
    places.push({ id, label: name, ...(details && typeof light === 'boolean' && { light }),
      ...(details && typeof sheltered === 'boolean' && { sheltered }) });
  }
  for (const { id: from, neighbors } of view.places) {
    if (!visible.has(from)) continue;
    for (const to of neighbors) {
      if (visible.has(to) && current.every(g => permitsEdge(g, from, to))) edges.push({ from, to });
    }
  }
  // townWorld already includes public facilities in items. Never traverse contents.
  const visibleObjects = new Map();
  for (const { id, name, placeId: place, lit } of view.items) {
    if (visible.has(place) && worldText(id) && worldText(name) && current.every(g => g.objects?.get(id) === place)) {
      objects.push({ id, label: name, place, ...(details && typeof lit === 'boolean' && { lit }) });
      visibleObjects.set(id, place);
    }
  }
  for (const { id, placeId: place, segment, activity, usingFacilityId } of view.actors) {
    if (!current.every(g => g.actors?.has(id))) continue;
    const ref = audience.actorRefs?.get(id);
    if (!worldText(ref?.id) || !worldText(ref.label)) continue;
    if (segment != null) {
      const start = starts?.get(segment.ref);
      if (place != null || !matches(start) || audience.moves?.get(id)?.state !== segment.state) continue;
      const motion = ordinaryMotion(id, segment, view.tick, edges, current, start);
      if (motion) actors.push({ id: ref.id, label: ref.label, motion });
    } else if (visible.has(place) && current.every(g => g.positions?.get(id) === place)) {
      const action = details && ['read', 'rest', 'sleep', 'preparing', 'focus', 'joint_activity'].includes(activity);
      actors.push({ id: ref.id, label: ref.label, place, ...(action && { activity }),
        ...(action && visibleObjects.get(usingFacilityId) === place && { usingFacilityId }) });
    }
  }
  const scene = { places, edges, objects, actors };
  if (details && places.length) {
    if (view.preset === 'preset.seaside') scene.preset = view.preset;
    for (const key of ['weather', 'phase']) {
      if (worldText(view.environment?.[key])) scene[key] = view.environment[key];
    }
  }
  return scene;
}

// One instance per viewport, scoped to a mount. capture(scope) must synchronously
// sample the view, grants, time basis and already-authorized bindings in one read.
// This adapter never treats town_revision or the global fact count as a public cursor.
export function townSceneSource(capture, timestamp = Date.now) {
  const cursors = new WeakMap();
  function collect(scope) {
    const { worldInstanceId, view, grants, clock, bindings } = capture(scope);
    const visible = projectTownScene({ worldInstanceId, view }, { ...grants, scope });
    const locks = new Map();
    for (const kind of ['objects', 'actors']) {
      for (const item of visible[kind]) {
        const art = bindings?.[kind]?.get(item.id);
        if (!art || art.visualRevision !== scope.visualRevision || art.place !== item.place ||
            !item.place || !art.ref || !art.lock) continue;
        const { format, size, sha256 } = art.lock;
        const old = locks.get(art.ref);
        if (old && (old.format !== format || old.size !== size || old.sha256 !== sha256)) {
          throw Error('CONFLICTING_ASSET');
        }
        locks.set(art.ref, { format, size, sha256 });
        item.assetRef = art.ref;
      }
    }
    const basis = {rate:clock.rate, paused:clock.paused};
    const key = JSON.stringify([visible, view.tick, basis, [...locks]]);
    return {visible, tick:view.tick, clock:basis, key, locks};
  }
  return {
    readScene(scope) {
      const { visible, tick, clock, key, locks } = collect(scope);
      const prev = cursors.get(scope);
      const seq = prev?.key === key ? prev.seq : (prev?.seq ?? 0) + 1;
      const { worldInstanceId, runGeneration, permissionVersion, visualRevision } = scope;
      const generatedAt = Math.max(prev?.generatedAt ?? 0, timestamp());
      if (!nonnegative(generatedAt) || !nonnegative(tick)) throw Error('NOT_AVAILABLE');
      const watermark = { seq, version:seq, tick, generatedAt, complete:true };
      cursors.set(scope, {key,seq,generatedAt});
      return {snapshot:{schema:'ema.scene/v1',worldInstanceId,runGeneration,permissionVersion,
        visualRevision,clock,watermark,...visible},locks};
    },
    isCurrent(scope, snapshot) {
      const cursor=cursors.get(scope);
      return !!cursor && snapshot.watermark.seq === cursor.seq && collect(scope).key === cursor.key;
    }
  };
}

// Fixed workshop reader. This declaration is deliberately separate from both
// project access and Mod management. No request can select another plugin,
// grant itself a wider purpose or change an install/permission generation.
const reader = Object.freeze({ pluginId: 'ema.harbor', pluginVersion: '1.0.0',
  installGeneration: 1, purpose: 'map', visualRevision: 1 });
const publicMap = Object.freeze({ canRead: true, publicOnly: true, details: true });
const workshopAccess = identity => ({
  viewer: { ...publicMap, canRead: identity.subject === 'workshop-owner' },
  plugin: { ...publicMap, canRead: identity.pluginId === reader.pluginId && identity.purpose === 'map' },
  permissionVersion: 1, grantGeneration: 1
});

function mapGrant(scope, view, grant) {
  // The only population this reader can authorize is the current public map.
  // A trusted host may additionally restrict either party by place or actor.
  const places = new Set(), edges = new Map(), objects = new Map(), positions = new Map();
  for (const { id, neighbors } of view.places) {
    if (grant.places && !grant.places.has(id)) continue;
    places.add(id);
    edges.set(id, new Set(neighbors.filter(to => !grant.edges || grant.edges.get(id)?.has(to))));
  }
  for (const { id, placeId } of view.items) {
    if (places.has(placeId) && (!grant.objects || grant.objects.has(id))) objects.set(id, placeId);
  }
  for (const { id, placeId } of view.actors) {
    if (places.has(placeId) && (!grant.actors || grant.actors.has(id))) positions.set(id, placeId);
  }
  return { ...scope, places, edges, objects, positions, actors: new Set(positions.keys()), details: grant.details === true };
}

export function workshopScene({ worldInstanceId, databaseId, capture, basis, clock, authority = workshopAccess }) {
  let scope;
  const issued = new WeakMap();
  const actorRef = id => digest(['map-v1', worldInstanceId, databaseId, id]);
  function authorize() {
    const target = basis();
    if (!target || !worldText(target.scopeRef) || !nonnegative(target.runGeneration) ||
        typeof target.paused !== 'boolean') throw Error('FORBIDDEN');
    const identity = { ...reader, worldInstanceId, scopeRef: target.scopeRef,
      runGeneration: target.runGeneration, subject: 'workshop-owner' };
    const access = authority(Object.freeze(identity));
    if (![access?.viewer, access?.plugin].every(g => g?.canRead === true && g.publicOnly === true) ||
        !nonnegative(access.permissionVersion) || !nonnegative(access.grantGeneration)) throw Error('FORBIDDEN');
    const next = { ...identity, permissionVersion: access.permissionVersion, grantGeneration: access.grantGeneration };
    if (!scope || !binding.every(k => scope[k] === next[k])) scope = Object.freeze(next);
    return { scope, access, paused: target.paused };
  }
  const source = townSceneSource(current => {
    const { scope: live, access, paused } = authorize();
    if (current !== live) throw Error('FORBIDDEN');
    const view = capture();
    const audience = mapGrant(current, view, publicMap);
    audience.actorRefs = new Map(view.actors.map(({ id, name }) => [id, { id: actorRef(id), label: name }]));
    const grants = { audience, viewer: mapGrant(current, view, access.viewer), plugin: mapGrant(current, view, access.plugin) };
    return { worldInstanceId, view, grants, clock: { paused, rate: paused ? 0 : 1 } };
  }, clock);
  return {
    actorRef,
    read() {
      const { scope: current } = authorize();
      const { snapshot } = source.readScene(current);
      issued.set(snapshot, current);
      return snapshot;
    },
    current(snapshot) {
      // Distinct grants may have the same visible sequence and revision.
      const previous = issued.get(snapshot);
      return authorize().scope === previous && source.isCurrent(previous, snapshot);
    }
  };
}
