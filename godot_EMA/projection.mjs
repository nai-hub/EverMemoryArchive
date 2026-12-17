// Locally supplied data only. There is deliberately no API client in this phase.
const rooms = new Map([
  ['home-living-room','living'], ['study-desk','bedroom'],
  ['kitchen','kitchen'], ['balcony','garden'],
]);
const poses = new Set(['idle','reading','resting','walking','organizing','sleeping']);
const positive = n => Number.isSafeInteger(n) && n > 0;

// One cursor for one binding. A generation change requires a new trusted binding.
export function createProjection({personaId,authorityEpoch,runtimeGeneration}) {
  if (!personaId || typeof personaId !== 'string' || !positive(authorityEpoch) || !positive(runtimeGeneration)) {
    throw Error('Invalid binding');
  }
  let revision = -1;
  return function accept(packet) {
    const p=packet?.snapshot?.presence;
    if (packet?.ok !== true || packet.personaId !== personaId || p?.personaId !== personaId ||
        p.authorityEpoch !== authorityEpoch || p.runtimeGeneration !== runtimeGeneration ||
        !Number.isSafeInteger(packet.revision) || packet.revision <= revision ||
        typeof p.enabled !== 'boolean') return null;
    revision = packet.revision;
    // A valid but unrenderable update must clear stale imagery. Do not substitute home.
    if (!p.enabled) return {revision, unavailable:'disabled'};
    if (!rooms.has(p.currentLocationId)) return {revision, unavailable:'outside'};
    if (!poses.has(p.posture)) return {revision, unavailable:'unknown'};
    return {revision, room:rooms.get(p.currentLocationId), posture:p.posture};
  };
}

export const sampleBinding = Object.freeze({personaId:'preview-resident',authorityEpoch:1,runtimeGeneration:1});
export const samples = [
  ['home-living-room','idle'], ['study-desk','reading'], ['kitchen','organizing'],
  ['balcony','resting'], ['lighthouse-square','walking'], ['study-desk','sleeping']
];
export function example(index, revision) {
  const [currentLocationId, posture]=samples[index];
  return {ok:true,personaId:sampleBinding.personaId,revision,snapshot:{presence:{
    ...sampleBinding,enabled:true,currentLocationId,posture
  }}};
}
