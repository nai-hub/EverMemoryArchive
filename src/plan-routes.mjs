// A route is a bounded 2..8-hop path of actor-known adjacent moves.
// The first edge is visible now; subsequent edges come from this actor's own
// active observations in the same permission, generation and session.
// Stored observations are knowledge, not reachability authority: the world
// rechecks each edge in world_edges when that leg executes.

export function ensureRouteTableMigration(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS plan_route_observations(
    receiptId TEXT NOT NULL REFERENCES world_observations(receiptId),
    personaId TEXT NOT NULL,permissionVersion INTEGER NOT NULL,runtimeGeneration INTEGER NOT NULL,
    sessionId TEXT NOT NULL,bindingVersion INTEGER,fromPlace TEXT NOT NULL,toPlace TEXT NOT NULL,
    toName TEXT NOT NULL,observedAt INTEGER NOT NULL,PRIMARY KEY(receiptId,toPlace));
    CREATE INDEX IF NOT EXISTS plan_route_known ON plan_route_observations(
      personaId,permissionVersion,runtimeGeneration,sessionId,bindingVersion,fromPlace,observedAt);`);
  const existing = db.prepare(`SELECT sql FROM sqlite_schema WHERE type='table' AND name='plan_route_legs'`).get();
  if (!existing) {
    db.exec(`CREATE TABLE plan_route_legs(
      itemId TEXT NOT NULL,revision INTEGER NOT NULL,step INTEGER NOT NULL CHECK(step >= 1 AND step <= 8),
      activityId TEXT UNIQUE,actionReceipt TEXT NOT NULL UNIQUE,evidenceId TEXT NOT NULL UNIQUE,
      fromPlace TEXT NOT NULL,toPlace TEXT NOT NULL,afterRevision INTEGER NOT NULL,state TEXT NOT NULL,
      PRIMARY KEY(itemId,revision,step),FOREIGN KEY(itemId) REFERENCES appointments(itemId));`);
    return false;
  }
  if (/CHECK\s*\(\s*step\s+IN\s*\(\s*1\s*,\s*2\s*\)\s*\)/i.test(existing.sql)) {
    const migrate = () => {
      db.exec(`ALTER TABLE plan_route_legs RENAME TO plan_route_legs_legacy;
        CREATE TABLE plan_route_legs(
          itemId TEXT NOT NULL,revision INTEGER NOT NULL,step INTEGER NOT NULL CHECK(step >= 1 AND step <= 8),
          activityId TEXT UNIQUE,actionReceipt TEXT NOT NULL UNIQUE,evidenceId TEXT NOT NULL UNIQUE,
          fromPlace TEXT NOT NULL,toPlace TEXT NOT NULL,afterRevision INTEGER NOT NULL,state TEXT NOT NULL,
          PRIMARY KEY(itemId,revision,step),FOREIGN KEY(itemId) REFERENCES appointments(itemId));
        INSERT INTO plan_route_legs(itemId,revision,step,activityId,actionReceipt,evidenceId,fromPlace,toPlace,afterRevision,state)
          SELECT itemId,revision,step,activityId,actionReceipt,evidenceId,fromPlace,toPlace,afterRevision,state FROM plan_route_legs_legacy;
        DROP TABLE plan_route_legs_legacy;`);
    };
    if (db.isTransaction) migrate();
    else {
      db.exec(`SAVEPOINT route_table_migration`);
      try {
        migrate();
        db.exec(`RELEASE SAVEPOINT route_table_migration`);
      } catch (err) {
        db.exec(`ROLLBACK TO SAVEPOINT route_table_migration`);
        db.exec(`RELEASE SAVEPOINT route_table_migration`);
        throw err;
      }
    }
    return true;
  }
  return false;
}

export function planRoutes({db,scopeOf,routeRef}) {
  ensureRouteTableMigration(db);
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

  function buildKnownGraph(personaId,pv,rg,sessionId='',bindingVersion=null) {
    const normSession=sessionId??'';
    const expectedSession=normSession===''?null:normSession;
    const normBinding=bindingVersion??null;
    const known=rows(`SELECT r.*,w.origin FROM plan_route_observations r
      JOIN world_calls w ON w.receipt_id=r.receiptId
      WHERE r.personaId=? AND r.permissionVersion=? AND r.runtimeGeneration=? AND r.sessionId=?
        AND r.bindingVersion IS ?
      ORDER BY r.observedAt DESC,r.receiptId DESC,r.fromPlace ASC,r.toPlace ASC LIMIT 512`,
      personaId,pv,rg,normSession,normBinding).filter(row=>{
        const origin=JSON.parse(row.origin),source=scopeOf?.(origin.turnId);
        return origin.personaId===personaId && origin.permissionVersion===pv &&
          origin.runtimeGeneration===rg && (source?.sessionId??null)===expectedSession &&
          (source?.bindingVersion??null)===normBinding;
      });
    const graph=new Map();
    const edgeSeen=new Set();
    for (const row of known) {
      const edgeKey=`${row.fromPlace}\0${row.toPlace}`;
      if (edgeSeen.has(edgeKey)) continue;
      edgeSeen.add(edgeKey);
      if (!graph.has(row.fromPlace)) graph.set(row.fromPlace,[]);
      graph.get(row.fromPlace).push({
        fromPlace:row.fromPlace,
        toPlace:row.toPlace,
        toName:row.toName,
        receiptId:row.receiptId,
        observedAt:row.observedAt,
      });
    }
    for (const list of graph.values()) {
      list.sort((a,b)=>(a.toPlace<b.toPlace?-1:a.toPlace>b.toPlace?1:0));
    }
    return graph;
  }

  function candidates(c,s) {
    if (!enabled(c) || !s?.actor || !Array.isArray(s.destinations)) return [];
    const exits=[...s.destinations].sort((a,b)=>(a.id<b.id?-1:a.id>b.id?1:0));
    if (!exits.length) return [];
    const graph=buildKnownGraph(c.personaId,c.permissionVersion,c.runtimeGeneration,c.sessionId??'',binding(c));
    const visited=new Set([s.actor.place]);
    const queue=[];
    for (const exit of exits) {
      if (visited.has(exit.id)) continue;
      visited.add(exit.id);
      queue.push({
        currentPlace:exit.id,
        firstExit:exit,
        legs:[{kind:'move',from:s.actor.place,to:exit.id,label:exit.name,positionRevision:s.actor.revision}],
      });
    }
    const result=[];
    let head=0;
    while (head<queue.length && result.length<32) {
      const node=queue[head++];
      if (node.legs.length>=8) continue;
      const neighbors=graph.get(node.currentPlace)??[];
      for (const edge of neighbors) {
        if (visited.has(edge.toPlace)) continue;
        visited.add(edge.toPlace);
        const nextLegs=[...node.legs,{kind:'move',from:edge.fromPlace,to:edge.toPlace,label:edge.toName}];
        const identity=[s.actor.place,s.actor.revision,...nextLegs.map(l=>l.to),edge.receiptId];
        const label=nextLegs.map(l=>l.label).join(' → ');
        result.push({
          goalRef:routeRef(c,identity),
          via:node.firstExit.name,
          to:edge.toName,
          hops:nextLegs.length,
          goal:{
            kind:'route',
            label,
            observationReceipt:edge.receiptId,
            legs:nextLegs,
          },
        });
        if (result.length===32) break;
        if (nextLegs.length<8) {
          queue.push({currentPlace:edge.toPlace,firstExit:node.firstExit,legs:nextLegs});
        }
      }
    }
    return result;
  }

  function view(c,s) {
    return candidates(c,s).map(({goalRef,via,to,hops,goal})=>({
      goalRef,
      via,
      to,
      ...(hops>2 && {hops,path:goal.label}),
    }));
  }

  function resolve(c,s,goalRef) {
    return candidates(c,s).find(route=>route.goalRef===goalRef)?.goal;
  }

  function next(a,goal) {
    if (goal?.kind!=='route' || !Array.isArray(goal.legs) || goal.legs.length<2 || goal.legs.length>8) return null;
    const completed=rows(`SELECT step,afterRevision FROM plan_route_legs WHERE itemId=? ORDER BY step`,a.itemId);
    const k=completed.length+1;
    if (k>goal.legs.length) return null;
    if (completed.some((row,idx)=>row.step!==idx+1)) return null;
    const leg=goal.legs[k-1];
    return {
      step:k,
      goal:{
        ...leg,
        ...(k>1 && {positionRevision:completed[k-2].afterRevision}),
      },
    };
  }

  function progress(a,step,leg,execution,effect) {
    if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
    if (!Number.isSafeInteger(step) || step<1 || step>8) throw Error('INVALID_ROUTE_STEP');
    if (!run(`INSERT INTO plan_route_legs VALUES(?,?,?,?,?,?,?,?,?,?)`,a.itemId,a.revision,step,
      execution.activityId??null,execution.receiptId,effect.evidence_id,leg.from,leg.to,effect.afterRevision,'completed').changes) throw Error('ROUTE_FENCE');
  }

  function completed(itemId) {
    return get('SELECT count(*) n FROM plan_route_legs WHERE itemId=?',itemId)?.n??0;
  }

  return Object.freeze({observe,view,resolve,next,progress,completed,buildKnownGraph});
}
