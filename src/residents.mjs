// A town without an installation coordinator keeps the single-world contract.
// In managed worlds both proofs must agree. Never infer presence from enabled.
const managed=new WeakMap();
// A stored player anchor is not an NPC presence. Only the isolated host opts in,
// after creating its binding table. Role observations and hearing share this filter.
const isolated=new WeakMap();
export function isolateResidentActor(db,hear,nearby,survey) {
  isolated.set(db,{binding:db.prepare('SELECT 1 FROM player_binding WHERE actorId=?'),hear,nearby,survey});
}
// A physical survey can restrict the isolated lab's public edges. It cannot
// add destinations or grant authority to ordinary worlds.
export const residentSurvey = db => isolated.get(db)?.survey;
// The player adapter registers the lab before the first join. Both role
// observations and the final movement CAS use the destination edge alias e.
export function roleExitSQL(db) {
  return isolated.has(db) ? `EXISTS(SELECT 1 FROM world_place_meta m WHERE m.placeId=e.dst
    AND m.isPrivate=0 AND m.isolatedZone IS NULL)` : '1';
}
// A player is never a persona. Only a live, local host grant can supply
// the independent target; the saved position alone grants no visibility.
export function nearbyResident(db,place,personaId) {
  const host=isolated.get(db);
  const row=db.isTransaction && host?.nearby?.(personaId);
  if (!row || row.place!==place || !row.lease || !row.actorId || !host.binding.get(row.actorId) ||
      ![row.revision,row.generation].every(n=>Number.isSafeInteger(n) && n>0)) return null;
  return row;
}
// A role addressing the player has no persona addressee to wake. Other
// listeners retain their actual hearing, not a turn on the player's behalf.
export function roleWakeSQL(db) {
  return isolated.get(db)?.nearby ? `NOT EXISTS(SELECT 1 FROM social_speeches sp
    JOIN player_binding b ON b.actorId=sp.targetId WHERE sp.eventId=f.eventId)` : '1';
}
export function isolatedHearing(db,eventId) {
  isolated.get(db)?.hear?.(eventId);
}
// Player speech goes through authenticated personal delivery, not a second
// raw transcript via the role-only listen tool.
export function roleSpeechSQL(db) {
  return isolated.has(db)?'NOT EXISTS(SELECT 1 FROM player_binding WHERE actorId=sp.speakerId)':'1';
}
export function bindResidents(db,current) {
  db.function('ema_resident',{directOnly:true},(personaId,soulId,generation)=>
    Number(current({personaId,soulId,generation})===true));
  managed.set(db,db.prepare(`SELECT 1 FROM town_presence WHERE personaId=? AND state='PRESENT'
    AND ema_resident(personaId,soulId,generation)`));
}
export function isResident(db,id) {
  if (id && isolated.get(db)?.binding.get(id)) return false;
  const check=managed.get(db);
  return !check || !!(id && check.get(id));
}
export function residentSQL(db,column) {
  if (!/^(?:[a-zA-Z_]\w*\.)?[a-zA-Z_]\w*$/.test(column)) throw Error('INVALID_COLUMN');
  const roles=managed.has(db)?`${column} IN (SELECT personaId FROM town_presence WHERE state='PRESENT'
    AND ema_resident(personaId,soulId,generation))`:'1';
  return isolated.has(db)?`(${roles} AND ${column} NOT IN (SELECT actorId FROM player_binding WHERE actorId IS NOT NULL))`:roles;
}
