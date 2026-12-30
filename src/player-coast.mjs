// R20-05/06/08. Isolated I07 only. The adapter signs the complete choice and
// owns the presence fence, savepoint, receipt and idempotency key. No timers.
import { randomUUID } from 'node:crypto';
import { evaluatePlaceEnvironment } from './environment-rules.mjs';
import { floorCount, handCount } from './object-rules.mjs';
import { playerFree, playerUnits, shellState, chimeState, flowerState } from './player-world.mjs';
import { emptyBed, gardenAt } from './harbor-garden.mjs';
import { digest } from './runtime.mjs';
import { worldLimit, worldText } from './world.mjs';

const check = ok => { if (!ok) throw Error('BLOCKED'); };
const changed = result => check(result.changes === 1);
const sites = new Map([
  ['beach', ['coast-pool', '潮池', 0]], ['market', ['coast-bench', '手作台', 0]],
  ['home', ['coast-hook', '窗边挂钩', 1]], ['square', ['coast-rack', '公共风铃架', 2]],
]);
const harborSites = new Map([
  ['garden', ['harbor-bed', '海风花圃', 0]], ['home', ['harbor-vase', '花瓶', 1]],
]);
const interval = 1800;

function seedSites(db, group) {
  const { tick } = db.prepare('SELECT tick FROM world_clock').get();
  for (const [place, [id, name, slots]] of group) {
    check(floorCount(db, place) < worldLimit);
    const state = place === 'beach' ? JSON.stringify({ stock: 2, at: tick }) : id === 'harbor-bed' ? emptyBed : '{}';
    db.prepare(`INSERT INTO world_entities(id,defId,name,fixed,placeId,state) VALUES(?,?,?,1,?,?)`)
      .run(id, slots ? 'object.storage' : 'object.solid', name, place, state);
    // Dedicated mounting slots, not general-purpose public storage.
    if (slots) db.prepare(`INSERT INTO entity_containers(entityId,capacity,opened,transparent,acceptTags)
      VALUES(?,?,1,1,'[]')`).run(id, slots);
  }
}

// A pre-garden harbor gains the two fixtures together. Never refill, reset
// or reclaim anything on reopen, or repair a partially missing pair.
export function setupCoast(db, harbor = false) {
  check(db.isTransaction && db.prepare(`SELECT 1 FROM ema_store WHERE project_id='ema-resident-lab'
    AND (SELECT count(*) FROM world_places)=6 AND (SELECT count(*) FROM world_places
      WHERE id IN ('home','beach','market','square','terrace','garden'))=6`).get());
  if (harbor === true) {
    const { n } = db.prepare("SELECT count(*) n FROM world_entities WHERE id IN ('harbor-bed','harbor-vase')").get();
    check(n !== 1);
    // A full old floor must still open so the resident can clear space.
    // Defer both additions until a later open rather than evict an item.
    if (!n && [...harborSites.keys()].every(place => floorCount(db, place) < worldLimit)) seedSites(db, harborSites);
  }
  if (db.prepare("SELECT 1 FROM world_entities WHERE id='coast-pool'").get()) return;
  seedSites(db, sites);
  db.prepare(`UPDATE world_entities SET state=?,revision=revision+1 WHERE state='{}' AND owner IS NULL AND fixed=0
    AND ((id='shell' AND placeId='beach' AND defId='loot.pink_shell') OR
         (id='shell2' AND placeId='terrace' AND defId='item.custom'))`).run(shellState);
}

export function disposeChimes(db, actorId) {
  if (!worldText(actorId)) return [];
  return playerUnits(db, actorId).filter(e => e.state === chimeState && Number.isSafeInteger(e.revision + 1))
    .map(({ id, name, revision }) => ({ id, name, revision }));
}

// Both sources share the same two physical slots and version. Role access
// does not require the player to be online or in sight of the square.
export function freeRack(db, tick) {
  const rack = db.prepare(`SELECT e.revision FROM world_entities e
    JOIN entity_containers c ON c.entityId=e.id JOIN mat_lights l ON l.place=e.placeId AND l.lit=1
    JOIN world_place_meta m ON m.placeId=e.placeId AND m.isPrivate=0 AND m.isolatedZone IS NULL
    WHERE e.id='coast-rack' AND e.placeId='square' AND e.fixed=1 AND e.owner IS NULL
      AND e.defId='object.storage' AND ${playerFree} AND c.capacity=2 AND c.opened=1 AND c.acceptTags='[]'
      AND (SELECT count(*) FROM world_entities WHERE parentId=e.id)<c.capacity`).get();
  return rack && Number.isSafeInteger(rack.revision + 1) && evaluatePlaceEnvironment(db, 'square', tick).lit
    ? rack.revision : null;
}

export function installChime(db, actorId, unit, rackVersion, { tick, receiptId }) {
  check(db.isTransaction && rackVersion && freeRack(db, tick) === rackVersion);
  check(disposeChimes(db, actorId).some(e => e.id === unit.id && e.revision === unit.revision));
  changed(db.prepare(`UPDATE world_entities SET revision=revision+1 WHERE id='coast-rack' AND revision=?`).run(rackVersion));
  changed(db.prepare(`UPDATE world_entities SET holderId=NULL,parentId='coast-rack',owner=NULL,state=?,revision=revision+1
    WHERE id=? AND revision=? AND owner=? AND holderId=? AND state=?`)
    .run(JSON.stringify({ installation: receiptId }), unit.id, unit.revision, actorId, actorId, chimeState));
  return '风铃已安装在公共架上，成为公共陈设。';
}

function poolAt(state, tick) {
  let pool;
  try { pool = JSON.parse(state); } catch { throw Error('BLOCKED'); }
  const { stock, at } = pool ?? {};
  check(Number.isSafeInteger(at) && at <= tick && Number.isInteger(stock) && stock >= 0 && stock <= 2);
  const steps = Math.floor((tick - at) / interval);
  const remaining = Math.min(2, stock + steps);
  // At capacity no elapsed time, not even a fractional interval, is banked.
  return { stock: remaining, at: remaining === 2 ? tick : at + steps * interval };
}

// Reconstruct the same bounded choices at commit. Never parse client input into
// an item list. The site revision fences contention; the signed id pins every
// distinct input and version, including the original unit on the home hook.
export function coastView(db, row, tick, harbor = false) {
  check(db.isTransaction && row && Number.isSafeInteger(tick) && row.homeId === 'home');
  const view = siteView(db, row, tick, sites.get(row.place), harbor);
  if (harbor !== true || !harborSites.has(row.place)) return view;
  const extra = siteView(db, row, tick, harborSites.get(row.place), true);
  if (row.place === 'garden') return extra;
  if (extra.vase !== undefined) {
    view.vase = extra.vase;
    view.summary = [view.summary, extra.summary].filter(Boolean).join(' · ');
    view.actions.push(...extra.actions);
  }
  return view;
}

function siteView(db, row, tick, site, harbor) {
  const view = { summary: '', actions: [], hanging: false, rack: 0 };
  if (!site) return view;
  const [id, name, slots] = site;
  const station = db.prepare(`SELECT e.revision,e.state,l.lit,t.destination FROM world_entities e
    JOIN world_actors a ON a.place=e.placeId JOIN world_place_meta m ON m.placeId=a.place
    JOIN player_binding b ON b.actorId=a.id AND b.homeId='home' AND b.generation=? AND b.lease=?
    JOIN mat_lights l ON l.place=a.place LEFT JOIN entity_containers c ON c.entityId=e.id
    LEFT JOIN player_travel t ON t.actorId=a.id
    WHERE a.id=? AND a.revision=? AND e.placeId=? AND e.id=? AND e.fixed=1 AND e.owner IS NULL
    AND e.defId=? AND ${playerFree} AND m.isolatedZone IS NULL AND m.isPrivate=(a.place='home')
    AND NOT EXISTS(SELECT 1 FROM people WHERE personaId=a.id)
    AND (t.actorId IS NULL OR (?=1 AND t.origin=a.place AND t.destination=a.place))
    AND EXISTS(SELECT 1 FROM world_clock WHERE tick=?) AND NOT EXISTS(SELECT 1 FROM environment_advance)
    AND NOT EXISTS(SELECT 1 FROM environment_effects WHERE (state='scheduled' AND startAt<=?) OR (state='active' AND endAt<=?))
    AND ((c.entityId IS NULL AND ?=0) OR (c.capacity=? AND c.opened=1 AND c.acceptTags='[]'))`)
    .get(row.generation, row.lease, row.actorId, row.revision, row.place, id,
      slots ? 'object.storage' : 'object.solid', Number(harbor === true), tick, tick, tick, slots, slots);
  if (!station || !Number.isSafeInteger(station.revision + 1)) return view;
  if (!station.lit || !evaluatePlaceEnvironment(db, row.place, tick).lit) {
    view.summary = '光线太暗，看不清这里。';
    return view;
  }
  function offer(kind, label, units = []) {
    if (station.destination != null) return;
    if (!units.every(u => Number.isSafeInteger(u.revision + 1))) return;
    view.actions.push({ kind: `coast.${kind}`, label, revision: station.revision,
      id: JSON.stringify([id, ...units.map(u => [u.id, u.revision])]) });
  }
  if (id === 'harbor-bed') {
    const plot = gardenAt(station.state, tick);
    if (!plot) return view;
    view.garden = plot.garden;
    view.summary = plot.summary;
    if (plot.kind === 'harvest' && handCount(db, row.actorId) >= worldLimit) {
      view.summary = '海风花开了。背包已满，腾出一格再来摘吧。';
    } else if (plot.kind) offer(plot.kind, plot.label);
  } else if (row.place === 'beach') {
    const level = 500 - 500 * Math.cos(2 * Math.PI * (tick % 43200) / 43200);
    if (level > 680) view.summary = '正在涨潮，海水漫过了潮池。';
    else {
      const { stock } = poolAt(station.state, tick);
      view.summary = `${level < 350 ? '退潮' : '平潮'} · 潮池里有 ${stock}/2 枚贝壳，每半小时恢复一枚。`;
      if (floorCount(db, row.place) >= worldLimit) view.summary += '岸边没有落物的空位。';
      else if (stock) offer('forage', '赶海 · 找一枚贝壳');
    }
  } else if (row.place === 'market') {
    const shells = playerUnits(db, row.actorId).filter(e => e.state === shellState);
    view.summary = `手作台 · 两枚贝壳做一串风铃。随身可用 ${shells.length} 枚。`;
    if (shells.length >= 2 && handCount(db, row.actorId) - 2 < worldLimit) {
      offer('craft', `制作贝壳风铃（消耗${shells[0].name}、${shells[1].name}）`, shells.slice(0, 2));
    }
  } else {
    const children = db.prepare('SELECT id FROM world_entities WHERE parentId=?').all(id);
    if (id === 'harbor-vase') {
      if (station.state !== '{}' || children.length > 1) return view;
      const flowers = playerUnits(db, row.actorId, null, id).filter(e => e.state === flowerState);
      if (children.length) {
        const flower = flowers.find(e => e.id === children[0].id);
        if (!flower) return view;
        view.vase = true;
        view.summary = '花瓶里插着海风花';
        if (handCount(db, row.actorId) < worldLimit) offer('unvase', '取回海风花', [flower]);
      } else {
        view.vase = false;
        view.summary = '空花瓶';
        if (flowers.length) offer('vase', '把海风花插进花瓶', [flowers[0]]);
      }
      return view;
    } else if (row.place === 'home') {
      view.summary = `${name} · 空着`;
      if (children.length) {
        const hanging = playerUnits(db, row.actorId, null, id).find(e => e.id === children[0].id && e.state === chimeState);
        if (!hanging || children.length !== 1) return { ...view, summary: '挂钩暂不可用。' };
        view.hanging = true;
        view.summary = `${name} · 贝壳风铃`;
        if (handCount(db, row.actorId) < worldLimit) offer('unhang', '取下贝壳风铃', [hanging]);
        return view;
      }
    } else {
      // A filled slot alone isn't proof of a contribution. Don't disclose who
      // made or installed it, or call two receipts by one resident cooperation.
      const contributions = db.prepare(`SELECT json_extract(r.evidence,'$.actorId') actor FROM world_entities e
        JOIN player_receipts r ON r.receiptId=json_extract(e.state,'$.installation')
        WHERE e.parentId=? AND e.owner IS NULL AND e.defId='item.custom' AND r.kind='coast.install'
        AND json_extract(r.result,'$.status')='committed' AND json_extract(r.evidence,'$.actorId') IS NOT NULL
        AND json_extract(r.evidence,'$.action.id')=json_array(?,json_array(e.id,e.revision-1))`).all(id, id);
      // The isolated exchange ledger records only successful I07 effects, not
      // an offer, a tool invocation, or a second copy of the native receipt.
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='coast_exchange'").get()) {
        contributions.push(...db.prepare(`SELECT x.actorId actor FROM world_entities e
          JOIN coast_exchange x ON x.receiptId=json_extract(e.state,'$.installation')
          WHERE e.parentId=? AND e.owner IS NULL AND e.defId='item.custom' AND x.kind='install'
            AND x.itemId=e.id AND x.itemRevision=e.revision-1 AND x.place='square'`).all(id));
      }
      view.rack = contributions.length;
      view.summary = `公共风铃架 · ${view.rack}/2`;
      if (view.rack === 2) view.summary += new Set(contributions.map(c => c.actor)).size === 2 ? ' · 共同建成' : ' · 已建成';
    }
    if (children.length < slots) {
      for (const unit of disposeChimes(db, row.actorId)) {
        if (row.place === 'home') offer('hang', '挂上贝壳风铃', [unit]);
        else offer('install', '贡献并安装贝壳风铃（转为公共陈设）', [unit]);
      }
    }
  }
  return view;
}

function createUnit(db, id, owner, eventId, tick, state) {
  const defId = owner ? 'item.custom' : 'loot.pink_shell';
  const name = state === flowerState ? '海风花' : owner ? '贝壳风铃' : '粉贝壳';
  db.prepare(`INSERT INTO world_entities(id,defId,name,state,owner,holderId,placeId) VALUES(?,?,?,?,?,?,?)`)
    .run(id, defId, name, state, owner, owner, owner ? null : 'beach');
  db.prepare(`INSERT INTO entity_origins(entityId,sourceEvent,rule,at,definitionDigest,initialPortions) VALUES(?,?,1,?,?,0)`)
    .run(id, eventId, tick, digest({ id, defId, name, owner, eventId, tick }));
}

export function coastEffect(db, row, action, { tick, eventId, receiptId, harbor = false }) {
  check(db.isTransaction && worldText(eventId) && worldText(receiptId));
  const choice = coastView(db, row, tick, harbor).actions.find(a =>
    a.kind === action?.kind && a.id === action.id && a.revision === action.revision);
  check(choice);
  const [site, ...units] = JSON.parse(choice.id);
  const { actorId } = row;
  if (site === 'harbor-bed') {
    const state = db.prepare('SELECT state FROM world_entities WHERE id=?').get(site).state;
    const plot = gardenAt(state, tick);
    check(plot?.kind && choice.kind === 'coast.' + plot.kind);
    changed(db.prepare('UPDATE world_entities SET state=?,revision=revision+1 WHERE id=? AND revision=?')
      .run(plot.next, site, choice.revision));
    if (plot.kind === 'harvest') createUnit(db, randomUUID(), actorId, eventId, tick, flowerState);
    return plot.message;
  }
  if (choice.kind === 'coast.forage') {
    const state = db.prepare('SELECT state FROM world_entities WHERE id=?').get(site).state;
    const pool = poolAt(state, tick);
    pool.stock--;
    changed(db.prepare(`UPDATE world_entities SET state=?,revision=revision+1 WHERE id=? AND revision=?`)
      .run(JSON.stringify(pool), site, choice.revision));
    createUnit(db, randomUUID(), null, eventId, tick, shellState);
    return '找到一枚粉贝壳，落在岸边，可以拾取。';
  }
  if (choice.kind === 'coast.install') {
    const [[id, revision]] = units;
    return installChime(db, actorId, { id, revision }, choice.revision, { tick, receiptId });
  }
  changed(db.prepare('UPDATE world_entities SET revision=revision+1 WHERE id=? AND revision=?').run(site, choice.revision));
  if (choice.kind === 'coast.craft') {
    const output = randomUUID();
    for (const [id, revision] of units) {
      changed(db.prepare(`UPDATE world_entities SET holderId=NULL,owner=NULL,state=?,revision=revision+1
        WHERE id=? AND revision=? AND holderId=? AND owner=? AND state=?`)
        .run(JSON.stringify({ spentIn: output }), id, revision, actorId, actorId, shellState));
    }
    createUnit(db, output, actorId, eventId, tick, chimeState);
    return '用两枚贝壳做成一串风铃，已放入背包。';
  }
  const [[id, revision]] = units;
  const vase = site === 'harbor-vase';
  const take = choice.kind === (vase ? 'coast.unvase' : 'coast.unhang');
  changed(db.prepare(`UPDATE world_entities SET holderId=?,parentId=?,revision=revision+1
    WHERE id=? AND revision=? AND owner=? AND holderId IS ? AND parentId IS ? AND state=?`)
    .run(take ? actorId : null, take ? null : site,
      id, revision, actorId, take ? null : actorId, take ? site : null, vase ? flowerState : chimeState));
  if (vase) return take ? '海风花已取回背包。' : '海风花已插进家里的花瓶。';
  return take ? '风铃已取回背包。' : '风铃已挂在家中窗边。';
}
