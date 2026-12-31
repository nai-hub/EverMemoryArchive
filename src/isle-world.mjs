// I07. The isolated writer owns the survey and revision. Neither the camera
// nor editable map data grants a route, a resident action or a new place.
import { SIZE, ISLE_TOOLS, LANDINGS, friendAt, regionAt, canStand, canStep,
  newIsland, validIsland, paintIsland, isleReach, isleRoute } from './isle-map.mjs';
import { distance } from './coast-path.mjs';

const historyLimit = 24;
const check = ok => { if (!ok) throw Error('BLOCKED'); };
const blocked = message => ({ status: 'blocked', message });
const exact = (value, ...keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value,k));
const landing = place => ({ ...LANDINGS[place] });
const offset = ({x,y}) => y * SIZE + x;
const direction = { N:[0,-1], S:[0,1], E:[1,0], W:[-1,0] };
const rack = {x:26,y:20}, approach = {x:26,y:21};

function validEdit(edit) {
  if (!Number.isSafeInteger(edit?.version) || edit.version < 1) return false;
  if (edit.tool === 'undo' || edit.tool === 'redo') return exact(edit,'version','tool');
  if (edit.tool === 'import') return exact(edit,'version','tool','map') &&
    typeof edit.map === 'string' && edit.map.length === SIZE * SIZE;
  return exact(edit,'version','tool','points') && ISLE_TOOLS.includes(edit.tool) &&
    Array.isArray(edit.points) && edit.points.length > 0 && edit.points.length <= 64 &&
    edit.points.every(p => exact(p,'x','y') && Number.isSafeInteger(p.x) && Number.isSafeInteger(p.y));
}

// The finite grid is shared by players and native move. Check the exact
// directed region transitions as well as each physical step, also on arrival.
function survey(map,admitted,occupied = [],seats = []) {
  let walking = map;
  for (const point of occupied) {
    const i = offset(point);
    walking = walking.slice(0,i) + '#' + walking.slice(i+1);
  }
  const region = p => canStand(map,p) ? regionAt(p) : null;
  function validPath(path,allowed) {
    return path.length > 1 && path.length <= SIZE * SIZE && path.every((p,i) => {
      const here = region(p);
      if (!allowed.has(here)) return false;
      if (!i) return true;
      const previous = path[i-1], from = region(previous);
      return (here === from || allowed.get(from).has(here)) && canStep(walking,previous,p);
    });
  }
  function route(from,to,allowed) {
    const path = isleRoute(walking,from,to);
    return path && validPath(path,allowed) ? path : null;
  }
  function course(from,walk,allowed) {
    let to = walk;
    if (walk.direction) {
      const [dx,dy] = direction[walk.direction];
      to = { x:from.x+dx, y:from.y+dy };
      if (!canStep(walking,from,to)) return null;
    }
    if(seats.some(p=>offset(p)===offset(to)))return null;
    const path = route(from,to,allowed);
    if (!path) return null;
    const length = path.slice(1).reduce((n,p,i) => n + distance(path[i],p),0);
    return { path, run:walk.run, durationMs:Math.ceil(1000 * length / (walk.run ? 7 : 4)) };
  }
  return { region, reach:(a,b) => isleReach(map,a,b), admitted, course, validPath, route };
}

export function islandWorld(db,fresh) {
  check(db.isTransaction);
  if (fresh) {
    db.exec(`CREATE TABLE isle_landscape(singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      version INTEGER NOT NULL CHECK(version>0), map TEXT NOT NULL, undo TEXT NOT NULL, redo TEXT NOT NULL) STRICT`);
    db.prepare("INSERT INTO isle_landscape VALUES(1,1,?,'[]','[]')").run(newIsland());
  }
  const read = db.prepare('SELECT * FROM isle_landscape WHERE singleton=1');
  const current = db.prepare('SELECT map,version FROM isle_landscape WHERE singleton=1');
  const version = () => current.get().version;
  function history() {
    const row = read.get();
    if (!row || !validIsland(row.map) || !Number.isSafeInteger(row.version)) throw Error('INVALID_LAYOUT');
    for (const key of ['undo','redo']) {
      const list = JSON.parse(row[key]);
      if (!Array.isArray(list) || list.length > historyLimit || !list.every(validIsland)) throw Error('INVALID_LAYOUT');
      row[key] = list;
    }
    return row;
  }
  history(); // Never reseed or discard a damaged save.
  // Only the isolated island has local steps. The core's place revision
  // changes on district exit, so coming back never restores an old footfall.
  db.exec(`CREATE TABLE IF NOT EXISTS isle_role_steps(
    receiptId TEXT PRIMARY KEY REFERENCES world_calls(receipt_id) DEFERRABLE INITIALLY DEFERRED,
    actorId TEXT NOT NULL REFERENCES world_actors, place TEXT NOT NULL REFERENCES world_places,
    actorRevision INTEGER NOT NULL, terrain INTEGER NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL,
    path TEXT NOT NULL) STRICT`);
  const standing = `SELECT s.* FROM isle_role_steps s JOIN world_actors a
    ON s.actorId=a.id AND s.place=a.place AND s.actorRevision=a.revision`;
  const latest = db.prepare(`${standing} WHERE a.id=? AND a.place=? ORDER BY s.rowid DESC LIMIT 1`);
  const others = db.prepare(`${standing} WHERE a.id<>?`);
  function position(place,id) {
    const step = latest.get(id,place);
    return step ? {x:step.x,y:step.y} : friendAt(place,id);
  }
  const dropped = () => db.prepare(`SELECT g.x,g.y FROM coast_ground g JOIN world_entities e
    ON e.id=g.id AND e.placeId=g.place AND e.revision=g.revision`).all();
  function occupiedByOther(id) {
    if ([...others.all(id),...dropped()].some(p => offset(p) === offset(approach))) return true;
    if (db.prepare(`SELECT 1 FROM player_binding b JOIN coast_position p USING(actorId)
      WHERE p.x=? AND p.y=?`).get(approach.x,approach.y)) return true;
    // An accepted grid step reserves its endpoint and both diagonal corners.
    const trip = db.prepare('SELECT path FROM player_travel JOIN coast_course USING(receiptId)').get();
    if (!trip) return false;
    const path = JSON.parse(trip.path);
    return path.some((p,i) => i && (p.x === approach.x || path[i-1].x === approach.x) &&
      (p.y === approach.y || path[i-1].y === approach.y));
  }
  function rackPlan(role) {
    const {map,version} = current.get();
    if (role.place !== 'square' || !canStep(map,approach,rack) || occupiedByOther(role.id)) return null;
    const from = position(role.place,role.id);
    const path = isleRoute(map,from,approach);
    if (!path || path.some(p => regionAt(p) !== role.place)) return null;
    return {version,actorRevision:role.revision,path};
  }
  // The existing exchange and native receipt share this transaction. A
  // rejected choice leaves both the chime and the actor where they were.
  function recordStep(actorId,plan,receiptId) {
    check(db.isTransaction && db.prepare(`INSERT INTO isle_role_steps
      SELECT e.receiptId,e.actorId,e.place,a.revision,?,?,?,? FROM coast_exchange e
      JOIN world_actors a ON a.id=e.actorId AND a.place=e.place
      WHERE e.actorId=? AND e.receiptId=? AND e.kind='install' AND e.place='square' AND a.revision=?`)
      .run(plan.version,approach.x,approach.y,JSON.stringify(plan.path),actorId,receiptId,plan.actorRevision).changes === 1);
  }
  function arrived(id,plan,receiptId) {
    const step = latest.get(id,'square'), {map,version} = current.get();
    return step?.receiptId === receiptId && step.actorRevision === plan.actorRevision &&
      step.terrain === version && version === plan.version && step.path === JSON.stringify(plan.path) &&
      plan.path.every((p,i) => i === 0 || canStep(map,plan.path[i-1],p)) &&
      step.x === approach.x && step.y === approach.y && canStep(map,approach,rack) && !occupiedByOther(id);
  }
  function admitted(player) {
    const allowed = new Map();
    for (const {placeId} of db.prepare(`SELECT placeId FROM world_place_meta WHERE isolatedZone IS NULL
      AND ((placeId='home' AND isPrivate=1 AND placeId=?) OR (placeId<>'home' AND isPrivate=0))`).all(player?.homeId ?? null)) {
      allowed.set(placeId,new Set());
    }
    for (const {src,dst} of db.prepare('SELECT src,dst FROM world_edges').all()) allowed.get(src)?.add(dst);
    return allowed;
  }
  const publicSeats=db.prepare(`SELECT a.place,a.id FROM world_actors a JOIN people p ON p.personaId=a.id AND p.enabled=1
    JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
    JOIN world_place_meta m ON m.placeId=a.place AND m.isPrivate=0 AND m.isolatedZone IS NULL
    JOIN mat_lights l ON l.place=a.place AND l.lit=1 WHERE a.id IN ('sage','star','tide')`);
  const layout = () => survey(current.get().map,admitted,others.all(''),publicSeats.all().map(p=>position(p.place,p.id)));
  // A role only sees its own reachable public exits. The core reconstructs
  // this list inside the write transaction and fences move refs by version.
  function exits(personaId,place,candidates) {
    const {map,version} = current.get(), allowed = admitted(), from = position(place,personaId);
    const chart = survey(map,admitted,others.all(personaId));
    return { version:[version,from], exits:candidates.filter(({id}) => {
      const to = friendAt(id,personaId);
      return from && to && chart.route(from,to,allowed);
    }) };
  }
  function friend(place,id) {
    const point = position(place,id);
    check(point);
    return { ...point, approach:landing(place) };
  }
  // A low fence can prevent handing over an object without blocking speech.
  function audible(point,place,id) {
    const other = position(place,id);
    return !!other && regionAt(point) === place && distance(point,other) <= 2.3;
  }
  function view(describe,place) {
    const {map,version,canUndo,canRedo} = db.prepare(`SELECT map,version,undo<>'[]' canUndo,redo<>'[]' canRedo
      FROM isle_landscape WHERE singleton=1`).get();
    const people = db.prepare(`SELECT a.id,a.place,d.displayName name FROM world_actors a
      JOIN people p ON p.personaId=a.id AND p.enabled=1 JOIN social_actors d ON d.personaId=a.id
      JOIN social_actor_state s ON s.personaId=a.id AND s.occluded=0 AND s.isolatedZone IS NULL
      JOIN world_place_meta m ON m.placeId=a.place AND m.isPrivate=0 AND m.isolatedZone IS NULL
      JOIN mat_lights l ON l.place=a.place AND l.lit=1
      WHERE a.id IN ('sage','star','tide') ORDER BY a.id`).all()
      .map(person => ({name:person.name, ...describe(person)}));
    const fixtures = [];
    if (place === 'square') {
      const site = db.prepare(`SELECT e.name FROM world_entities e JOIN mat_lights l ON l.place=e.placeId AND l.lit=1
        JOIN world_place_meta m ON m.placeId=e.placeId AND m.isPrivate=0 AND m.isolatedZone IS NULL
        WHERE e.id='coast-rack' AND e.fixed=1 AND e.placeId='square'`).get();
      if (site) fixtures.push({name:site.name,...rack,approach:{...approach}});
    }
    return { map,version,canUndo:!!canUndo,canRedo:!!canRedo,people,fixtures };
  }
  function edit(input,point) {
    const {map,version,undo,redo} = history();
    check(db.isTransaction && input.version === version && Number.isSafeInteger(version+1));
    let next, message;
    if (input.tool === 'undo') {
      next = undo.pop(); redo.push(map); message = '已撤销上一次造景。';
    } else {
      if (input.tool === 'redo') {
        next = redo.pop(); message = '已恢复上一次造景。';
      } else {
        const imported = input.tool === 'import';
        next = imported ? input.map : paintIsland(map,input.tool,input.points);
        message = imported ? '已导入岛屿布局。' : '已更新岛屿。';
        redo.length = 0;
      }
      undo.push(map);
      if (undo.length > historyLimit) undo.shift();
    }
    check(validIsland(next));
    if (next === map) return blocked('这里没有可更改的地块。');
    // Only current placements are occupied. Arrival in another district or
    // picking an item back up immediately releases its earlier cell.
    if ([point,...others.all(''),...dropped()].some(p => next[offset(p)] !== map[offset(p)])) {
      return blocked('人物或物品所在的地块不能改动。请先移开。');
    }
    check(db.prepare(`UPDATE isle_landscape SET version=version+1,map=?,undo=?,redo=?
      WHERE singleton=1 AND version=?`).run(next,JSON.stringify(undo),JSON.stringify(redo),version).changes === 1);
    return {status:'committed',version:version+1,message};
  }
  // Each public district is larger than the hearing radius. Directly
  // connected places can be a bridge apart, not merely across a door.
  const roleSurvey = Object.freeze({exits, adjacentHearing:false, position, rackPlan, recordStep, arrived});
  return Object.freeze({ landing, layout, version, roleSurvey, friend, audible, view, validEdit, edit });
}
