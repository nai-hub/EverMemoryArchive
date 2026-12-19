// The world kernel supplies validated public names only. Profile text is private.
export function socialDirectory(db) {
  function write(sql,...values) {
    if (!db.isTransaction || db.prepare(sql).run(...values).changes!==1) throw Error('INVALID_DIRECTORY');
  }
  function displayName(id,name) {
    if (typeof name!=='string' || !name.trim()) throw Error('INVALID_ARGUMENT');
    write('UPDATE social_actors SET displayName=? WHERE personaId=?',name,id);
  }
  function joinActor(id,alias) {
    write('INSERT INTO social_actors VALUES(?,?)',id,alias);
    write('INSERT INTO social_actor_state(personaId) VALUES(?)',id);
  }
  function addPlace(id) { write('INSERT INTO world_place_meta(placeId) VALUES(?)',id); }
  return {displayName,joinActor,addPlace};
}
