// A route is two actor-known adjacent moves. The first edge is visible now;
// the second must come from this actor's own active observation in the same
// permission, generation and session. Stored observations are knowledge, not
// reachability authority: the world rechecks each edge when that leg executes.
export function planRoutes({db,scopeOf,routeRef}) {
  db.exec(`CREATE TABLE IF NOT EXISTS plan_route_observations(
    receiptId TEXT NOT NULL REFERENCES world_observations(receiptId),
    personaId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,runtimeGeneration INTEGER NOT NULL,
    sessionId TEXT NOT NULL,bindingVersion INTEGER,fromPlace TEXT NOT NULL,toPlace TEXT NOT NULL,
    toName TEXT NOT NULL,observedAt INTEGER NOT NULL,PRIMARY KEY(receiptId,toPlace));
    CREATE INDEX IF NOT EXISTS plan_route_known ON plan_route_observations(
      personaId,permissionVersion,runtimeGeneration,sessionId,bindingVersion,fromPlace,observedAt);
    CREATE TABLE IF NOT EXISTS plan_route_legs(
      itemId TEXT NOT NULL,revision INTEGER NOT NULL,step INTEGER NOT NULL CHECK(step IN (1,2)),
      activityId TEXT UNIQUE,actionReceipt TEXT NOT NULL UNIQUE,evidenceId TEXT NOT NULL UNIQUE,
      fromPlace TEXT NOT NULL,toPlace TEXT NOT NULL,afterRevision INTEGER NOT NULL,state TEXT NOT NULL,
      PRIMARY KEY(itemId,revision,step),FOREIGN KEY(itemId) REFERENCES appointments(itemId));`);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const rows=(sql,...args)=>db.prepare(sql).all(...args);
  const run=(sql,...args)=>db.prepare(sql).run(...args);
  const enabled=c=>c?.lifeV2===true;
  const binding=c=>c.bindingVersion??null;

  function observe(c,s,receiptId) {
    if (!enabled(c)) return 0;
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    const source=scopeOf?.(c.turnId);
    const observed=get(`SELECT o.personaId,o.observedAt,w.origin,w.response FROM world_observations o
      JOIN world_calls w ON w.receipt_id=o.receiptId WHERE o.receiptId=?`,receiptId);
    if (!source || !observed || observed.personaId!==c.personaId || source.sessionId!==(c.sessionId??null) ||
        source.bindingVersion!==(c.bindingVersion??null) || s?.viewer?.personaId!==c.personaId) throw Error('MISSING_ROUTE_OBSERVATION');
    const origin=JSON.parse(observed.origin),response=JSON.parse(observed.response);
    if (origin.name!=='observe' || origin.personaId!==c.personaId || origin.permissionVersion!==c.permissionVersion ||
        origin.runtimeGeneration!==c.runtimeGeneration || response.receiptId!==receiptId || response.visible?.status!=='observed') return 0;
    const visible=new Set((response.visible.destinations??[]).map(d=>d?.destinationRef).filter(v=>typeof v==='string'));
    let saved=0;
    for (const exit of s.destinations??[]) if (visible.has(exit.destinationRef)) {
      saved+=run(`INSERT INTO plan_route_observations VALUES(?,?,?,?,?,?,?,?,?,?)`,receiptId,c.personaId,
        c.permissionVersion,c.runtimeGeneration,c.sessionId??'',binding(c),s.actor.place,exit.id,exit.name,observed.observedAt).changes;
    }
    return saved;
  }

  function candidates(c,s) {
    if (!enabled(c) || !s?.actor || !Array.isArray(s.destinations)) return [];
    const exits=new Map(s.destinations.map(exit=>[exit.id,exit]));
    if (!exits.size) return [];
    const known=rows(`SELECT r.*,w.origin FROM plan_route_observations r
      JOIN world_calls w ON w.receipt_id=r.receiptId
      WHERE r.personaId=? AND r.permissionVersion=? AND r.runtimeGeneration=? AND r.sessionId=?
        AND r.bindingVersion IS ? ORDER BY r.observedAt DESC,r.receiptId DESC,r.toPlace LIMIT 64`,
      c.personaId,c.permissionVersion,c.runtimeGeneration,c.sessionId??'',binding(c)).filter(row=>{
        const origin=JSON.parse(row.origin),source=scopeOf?.(origin.turnId);
        return origin.personaId===c.personaId && origin.permissionVersion===c.permissionVersion &&
          origin.runtimeGeneration===c.runtimeGeneration && source?.sessionId===(c.sessionId??null) &&
          source?.bindingVersion===(c.bindingVersion??null);
      });
    const seen=new Set(),result=[];
    for (const second of known) {
      const first=exits.get(second.fromPlace);
      const key=`${first?.id ?? ''}\0${second.toPlace}`;
      if (!first || seen.has(key)) continue;
      seen.add(key);
      const identity=[s.actor.place,s.actor.revision,first.id,second.toPlace,second.receiptId];
      result.push({goalRef:routeRef(c,identity),via:first.name,to:second.toName,goal:{
        kind:'route',label:`${first.name} → ${second.toName}`,observationReceipt:second.receiptId,
        legs:[
          {kind:'move',from:s.actor.place,to:first.id,label:first.name,positionRevision:s.actor.revision},
          {kind:'move',from:first.id,to:second.toPlace,label:second.toName},
        ],
      }});
      if (result.length===32) break;
    }
    return result;
  }

  function view(c,s) {
    return candidates(c,s).map(({goalRef,via,to})=>({goalRef,via,to}));
  }

  function resolve(c,s,goalRef) {
    return candidates(c,s).find(route=>route.goalRef===goalRef)?.goal;
  }

  function next(a,goal) {
    if (goal?.kind!=='route' || !Array.isArray(goal.legs) || goal.legs.length!==2) return null;
    const completed=rows(`SELECT step,afterRevision FROM plan_route_legs WHERE itemId=? ORDER BY step`,a.itemId);
    if (!completed.length) return {step:1,goal:{...goal.legs[0]}};
    if (completed.length===1 && completed[0].step===1) {
      return {step:2,goal:{...goal.legs[1],positionRevision:completed[0].afterRevision}};
    }
    return null;
  }

  function progress(a,step,leg,execution,effect) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (step!==1 && step!==2) throw Error('INVALID_ROUTE_STEP');
    if (!run(`INSERT INTO plan_route_legs VALUES(?,?,?,?,?,?,?,?,?,?)`,a.itemId,a.revision,step,
      execution.activityId??null,execution.receiptId,effect.evidence_id,leg.from,leg.to,effect.afterRevision,'completed').changes) throw Error('ROUTE_FENCE');
  }

  function completed(itemId) {
    return get('SELECT count(*) n FROM plan_route_legs WHERE itemId=?',itemId)?.n??0;
  }

  return Object.freeze({observe,view,resolve,next,progress,completed});
}
