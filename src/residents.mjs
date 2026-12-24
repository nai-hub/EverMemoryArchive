// A town without an installation coordinator keeps the single-world contract.
// In managed worlds both proofs must agree. Never infer presence from enabled.
const managed=new WeakMap();
export function bindResidents(db,current) {
  db.function('ema_resident',{directOnly:true},(personaId,soulId,generation)=>
    Number(current({personaId,soulId,generation})===true));
  managed.set(db,db.prepare(`SELECT 1 FROM town_presence WHERE personaId=? AND state='PRESENT'
    AND ema_resident(personaId,soulId,generation)`));
}
export function isResident(db,id) {
  const check=managed.get(db);
  return !check || !!(id && check.get(id));
}
export function residentSQL(db,column) {
  if (!/^(?:[a-zA-Z_]\w*\.)?[a-zA-Z_]\w*$/.test(column)) throw Error('INVALID_COLUMN');
  return managed.has(db)?`${column} IN (SELECT personaId FROM town_presence WHERE state='PRESENT'
    AND ema_resident(personaId,soulId,generation))`:'1';
}
