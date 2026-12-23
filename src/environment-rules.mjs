// Pure deterministic environment engine: solar cycle, weather spans, place lighting/audibility,
// and closed-form piecewise surface wetness integration bound to world_entities(id).
import { customPack } from './world-pack-context.mjs';

const OUTDOOR_DEFAULT_PLACES = new Set(['terrace', 'beach', 'square']);
const WEATHER_KINDS = new Set(['clear', 'cloudy', 'rain']);
const POST_RAIN_WINDOW = 7200;

const hasTable = (db, name) =>
  !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);

export function ensureEnvironmentTables(db) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (hasTable(db, 'town_environment_config') && hasTable(db, 'world_place_environment') &&
      hasTable(db, 'world_weather_spans') && hasTable(db, 'world_surface_states')) {
    return;
  }
  const pack = customPack(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS town_environment_config (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),
      enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
      ruleVersion INTEGER NOT NULL DEFAULT 1,
      updatedAt INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    INSERT OR IGNORE INTO town_environment_config VALUES(1,${pack?.environment.enabled ? 1 : 0},1,0);

    CREATE TABLE IF NOT EXISTS world_place_environment (
      placeId TEXT PRIMARY KEY REFERENCES world_places,
      sheltered INTEGER NOT NULL DEFAULT 1 CHECK(sheltered IN (0,1))
    ) STRICT;

    CREATE TABLE IF NOT EXISTS world_weather_spans (
      spanId TEXT PRIMARY KEY,
      kind TEXT NOT NULL ${pack ? 'CHECK(length(kind)>0)' : "CHECK(kind IN ('clear','cloudy','rain'))"},
      startAt INTEGER NOT NULL,
      endAt INTEGER NOT NULL,
      intensity INTEGER NOT NULL DEFAULT 100 CHECK(intensity BETWEEN 0 AND 100),
      sourceEffectId TEXT,
      CHECK(startAt < endAt)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS weather_spans_range ON world_weather_spans(startAt, endAt);

    CREATE TABLE IF NOT EXISTS world_surface_states (
      entityId TEXT PRIMARY KEY REFERENCES world_entities(id),
      wetness INTEGER NOT NULL CHECK(wetness BETWEEN 0 AND 1000),
      updatedAt INTEGER NOT NULL
    ) STRICT;
  `);
}

export function isEnvironmentEnabled(db) {
  if (customPack(db)?.environment.enabled === false) return false;
  if (!hasTable(db, 'town_environment_config')) return false;
  return db.prepare('SELECT enabled FROM town_environment_config WHERE singleton=1').get()?.enabled === 1;
}

export function enableEnvironment(db, at = 0, ruleVersion = 1) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  ensureEnvironmentTables(db);
  db.prepare('INSERT OR REPLACE INTO town_environment_config VALUES(1,1,?,?)').run(ruleVersion, at);
}

export function defaultShelteredFor(place, pack = null) {
  if (!place) return 1;
  if (place.sheltered !== undefined) return Number(Boolean(place.sheltered));
  const id = place.id ?? place.placeId;
  if (!pack && OUTDOOR_DEFAULT_PLACES.has(id)) return 0;
  if (place.kind === 'place') return 0;
  return 1;
}

export function seedPlaceEnvironment(db, places = [], { overwrite = false } = {}) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (!Array.isArray(places)) throw new TypeError('invalid places');
  ensureEnvironmentTables(db);
  const stmt = overwrite
    ? db.prepare('INSERT INTO world_place_environment(placeId, sheltered) VALUES(?, ?) ON CONFLICT(placeId) DO UPDATE SET sheltered=excluded.sheltered')
    : db.prepare('INSERT OR IGNORE INTO world_place_environment(placeId, sheltered) VALUES(?, ?)');
  for (const place of places) {
    const placeId = place?.id ?? place?.placeId;
    if (typeof placeId !== 'string' || !placeId) throw new TypeError('invalid place');
    stmt.run(placeId, defaultShelteredFor(place, customPack(db)));
  }
}

const phaseOffset = (tick, period) => ((tick % period) + period) % period;

export function solarCycle(tick, envConfig) {
  if (envConfig?.cycleMode === 'perpetual_day') return { phase: 'day', naturalLit: true, lightLevel: 'bright' };
  if (envConfig?.cycleMode === 'perpetual_night') return { phase: 'night', naturalLit: false, lightLevel: 'dark' };
  if (envConfig?.cycleMode === 'custom_cycle') {
    const offset = phaseOffset(tick, envConfig.cycleSeconds);
    const segment = envConfig.lightCurve.find(s => s.startSec <= offset && offset < s.endSec);
    if (!segment) throw Error('INVALID_LIGHT_CURVE');
    const { phase, naturalLit, sleepFactor } = segment;
    return { phase, naturalLit, lightLevel: !naturalLit ? 'dark' : sleepFactor > 0.5 ? 'dim' : 'bright' };
  }
  const d = new Date(tick * 1000);
  const mins = d.getHours() * 60 + d.getMinutes();
  if (mins >= 330 && mins < 450) return { phase: 'dawn', naturalLit: true, lightLevel: 'dim' };
  if (mins >= 450 && mins < 1050) return { phase: 'day', naturalLit: true, lightLevel: 'bright' };
  if (mins >= 1050 && mins < 1170) return { phase: 'dusk', naturalLit: true, lightLevel: 'dim' };
  return { phase: 'night', naturalLit: false, lightLevel: 'dark' };
}

function packWeather(pack, kind) {
  return pack.environment.weatherKinds.find(w => w.kind === kind);
}

export function weatherAt(db, at, placeId) {
  const pack = customPack(db);
  if (pack) {
    const active = hasTable(db, 'world_weather_spans') && db.prepare(`SELECT kind FROM world_weather_spans
      WHERE startAt <= ? AND endAt > ? ORDER BY startAt DESC, spanId DESC LIMIT 1`).get(at, at);
    const weather = packWeather(pack, active?.kind);
    if (weather && (!weather.shelteredOnly || !placeId || isPlaceSheltered(db, placeId))) return weather.kind;
    // No implicit seaside weather or post-rain tail in a pack without such a rule.
    return packWeather(pack, 'clear')?.kind ?? null;
  }
  if (!hasTable(db, 'world_weather_spans')) return 'clear';
  const active = db.prepare(`SELECT kind FROM world_weather_spans
    WHERE startAt <= ? AND endAt > ? AND kind IN ('rain','cloudy')
    ORDER BY (kind='rain') DESC, startAt DESC, spanId DESC LIMIT 1`).get(at, at);
  if (active) return active.kind;
  const recentRain = db.prepare(`SELECT 1 FROM world_weather_spans
    WHERE kind='rain' AND endAt <= ? AND endAt >= ? LIMIT 1`).get(at, at - POST_RAIN_WINDOW);
  if (recentRain) return 'post_rain';
  return 'clear';
}

export function isPlaceSheltered(db, placeId) {
  if (hasTable(db, 'world_place_environment')) {
    const row = db.prepare('SELECT sheltered FROM world_place_environment WHERE placeId=?').get(placeId);
    if (row) return Boolean(row.sheltered);
  }
  const pack = customPack(db);
  if (pack) return Boolean(defaultShelteredFor(pack.places.find(p => p.id === placeId), pack));
  return !OUTDOOR_DEFAULT_PLACES.has(placeId);
}

export function evaluatePlaceEnvironment(db, placeId, at, envConfig = customPack(db)?.environment) {
  const enabled = isEnvironmentEnabled(db);
  const sheltered = isPlaceSheltered(db, placeId);
  const solar = solarCycle(at, envConfig);
  const pack = customPack(db);
  const weather = enabled ? weatherAt(db, at, placeId) : pack ? null : 'clear';
  const weatherRule = pack && packWeather(pack, weather);

  let anyLampLit = false;
  if (hasTable(db, 'world_entities') && hasTable(db, 'entity_fixtures')) {
    const lamps = db.prepare(`SELECT e.state FROM world_entities e
      JOIN entity_fixtures ef ON ef.entityId=e.id
      WHERE e.placeId=? AND ef.template='lamp' AND e.rule=1`).all(placeId);
    for (const lamp of lamps) {
      let parsed = {};
      try { parsed = lamp.state ? JSON.parse(lamp.state) : {}; } catch { parsed = {}; }
      if (parsed.lit !== false) {
        anyLampLit = true;
        break;
      }
    }
  }

  const blackout = hasTable(db, 'mat_blackouts')
    ? !!db.prepare('SELECT 1 FROM mat_blackouts WHERE place=?').get(placeId)
    : false;
  const staticLit = hasTable(db, 'mat_lights')
    ? Boolean(db.prepare('SELECT lit FROM mat_lights WHERE place=?').get(placeId)?.lit ?? 1)
    : true;

  const lit = !enabled
    ? staticLit
    : (solar.naturalLit || anyLampLit) && !blackout;

  let rainAudible = false;
  if (enabled && (pack ? weatherRule?.dampensOutdoor : weather === 'rain')) {
    if (!sheltered) {
      rainAudible = true;
    } else if (hasTable(db, 'world_entities') && hasTable(db, 'entity_containers')) {
      if (hasTable(db, 'world_sight_vias') && hasTable(db, 'world_sights')) {
        const vias = db.prepare(`SELECT s.placeId AS sightPlaceId, ec.opened, ec.transparent
          FROM world_sight_vias v
          JOIN world_sights s ON s.id=v.sightId
          JOIN world_entities e ON e.id=v.objectId AND e.placeId=v.placeId AND e.rule=1
          JOIN entity_containers ec ON ec.entityId=e.id
          WHERE v.placeId=? AND (ec.opened=1 OR ec.transparent=1)`).all(placeId);
        rainAudible = vias.some(v => !isPlaceSheltered(db, v.sightPlaceId));
      }
      if (!rainAudible) {
        rainAudible = !!db.prepare(`SELECT 1 FROM world_entities e
          JOIN entity_containers ec ON ec.entityId=e.id
          WHERE e.placeId=? AND e.rule=1 AND ec.opened=1 AND ec.transparent=1 LIMIT 1`).get(placeId);
      }
    }
  }

  return {
    enabled,
    sheltered,
    phase: solar.phase,
    naturalLit: solar.naturalLit,
    lightLevel: solar.lightLevel,
    lit,
    weather,
    ...(weatherRule && { weatherLabel: weatherRule.label }),
    rainAudible,
    anyLampLit,
  };
}

export function surfaceStateFor(wetness) {
  if (wetness >= 600) return 'wet';
  if (wetness >= 200) return 'damp';
  return 'dry';
}

function solarBoundariesBetween(a, b, includeDim = false) {
  const edges = includeDim ? [[5, 30], [7, 30], [17, 30], [19, 30]] : [[5, 30], [19, 30]];
  const pts = [a, b];
  const startDate = new Date(a * 1000);
  startDate.setHours(0, 0, 0, 0);
  const endMs = b * 1000;
  for (let cursor = new Date(startDate); cursor.getTime() < endMs; cursor.setDate(cursor.getDate() + 1)) {
    for (const [hh, mm] of edges) {
      const bd = new Date(cursor);
      bd.setHours(hh, mm, 0, 0);
      const ts = Math.floor(bd.getTime() / 1000);
      if (ts > a && ts < b) pts.push(ts);
    }
  }
  return pts.sort((x, y) => x - y);
}

// Pack spans are mutually exclusive. Fold clipped intervals in chronological
// order (including declared clear-weather gaps), clamping at each rate change.
function packWetness(db, pack, start, end, initial, outdoors, indoors) {
  let wetness = initial;
  let cursor = start;
  const clear = packWeather(pack, 'clear');
  function apply(rule, until, intensity = 100) {
    const rate = rule?.wetDeltaPerHour ?? 0;
    const affected = rule?.shelteredOnly ? indoors : outdoors && (rate < 0 || rule?.dampensOutdoor !== false);
    if (affected) wetness = Math.min(1000, Math.max(0, wetness + rate * (until - cursor) / 3600 * intensity / 100));
    cursor = until;
  }
  const spans = db.prepare(`SELECT kind, startAt, endAt, intensity FROM world_weather_spans
    WHERE endAt > ? AND startAt < ? ORDER BY startAt, spanId`).iterate(start, end);
  for (const span of spans) {
    if (cursor < span.startAt) apply(clear, span.startAt);
    const rule = packWeather(pack, span.kind);
    apply(rule?.shelteredOnly && outdoors ? clear : rule, Math.min(end, span.endAt), span.intensity);
  }
  if (cursor < end) apply(clear, end);
  wetness = Math.round(wetness);
  return { wetness, surfaceState: surfaceStateFor(wetness) };
}

export function evaluateEntityWetness(db, entity, at) {
  if (!isEnvironmentEnabled(db) || !entity) return { wetness: 0, surfaceState: 'dry' };
  const entityId = entity.id ?? entity.entityId;
  const placeId = entity.placeId ?? entity.place ?? null;
  const holderId = entity.holderId ?? entity.holder ?? null;
  const parentId = entity.parentId ?? entity.inside ?? null;
  const onFloor = placeId != null && holderId == null && parentId == null;
  const exposed = onFloor && !isPlaceSheltered(db, placeId);

  const anchor = hasTable(db, 'world_surface_states')
    ? db.prepare('SELECT wetness, updatedAt FROM world_surface_states WHERE entityId=?').get(entityId)
    : null;
  let wetness = anchor ? anchor.wetness : 0;
  let t0 = anchor ? anchor.updatedAt : null;

  const pack = customPack(db);
  if (pack && t0 == null && hasTable(db, 'entity_origins')) {
    // A new resource cannot acquire weather exposure from before its creation.
    t0 = db.prepare('SELECT at FROM entity_origins WHERE entityId=?').get(entityId)?.at;
  }
  const hasSpans = hasTable(db, 'world_weather_spans');
  if (t0 == null) {
    if (!hasSpans) return { wetness: 0, surfaceState: 'dry' };
    const minStart = db.prepare('SELECT min(startAt) m FROM world_weather_spans WHERE startAt < ?').get(at)?.m;
    if (minStart == null) return { wetness: 0, surfaceState: 'dry' };
    t0 = minStart;
  }
  if (t0 >= at) {
    const clamped = Math.min(1000, Math.max(0, Math.round(wetness)));
    return { wetness: clamped, surfaceState: surfaceStateFor(clamped) };
  }

  if (pack) return packWetness(db, pack, t0, at, wetness, exposed, onFloor && !exposed);

  const spans = hasSpans
    ? db.prepare('SELECT kind, startAt, endAt FROM world_weather_spans WHERE endAt > ? AND startAt < ?').all(t0, at)
    : [];

  if (wetness === 0 && (!exposed || !spans.some(s => s.kind === 'rain'))) {
    return { wetness: 0, surfaceState: 'dry' };
  }

  const cuts = new Set([t0, at]);
  for (const sp of spans) {
    if (sp.startAt > t0 && sp.startAt < at) cuts.add(sp.startAt);
    if (sp.endAt > t0 && sp.endAt < at) cuts.add(sp.endAt);
  }
  const sortedCuts = [...cuts].sort((a, b) => a - b);

  for (let i = 0; i < sortedCuts.length - 1; i++) {
    const a = sortedCuts[i];
    const b = sortedCuts[i + 1];
    if (a >= b) continue;
    const isRain = spans.some(s => s.kind === 'rain' && s.startAt <= a && s.endAt >= b);
    const isCloudy = !isRain && spans.some(s => s.kind === 'cloudy' && s.startAt <= a && s.endAt >= b);

    if (exposed && isRain) {
      wetness = Math.min(1000, wetness + 400 * (b - a) / 3600);
    } else if (wetness > 0) {
      if (!exposed || isCloudy) {
        wetness = Math.max(0, wetness - 120 * (b - a) / 3600);
      } else if (b - a >= 36000) {
        wetness = 0;
      } else {
        const sub = solarBoundariesBetween(a, b);
        for (let j = 0; j < sub.length - 1; j++) {
          const s0 = sub[j];
          const s1 = sub[j + 1];
          if (s0 >= s1) continue;
          const rate = solarCycle(s0).naturalLit ? -250 : -120;
          wetness = Math.max(0, wetness + rate * (s1 - s0) / 3600);
        }
      }
    }
  }

  const finalWetness = Math.min(1000, Math.max(0, Math.round(wetness)));
  return { wetness: finalWetness, surfaceState: surfaceStateFor(finalWetness) };
}

export function settleEntitySurface(db, entityId, at) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  if (!isEnvironmentEnabled(db)) return null;
  ensureEnvironmentTables(db);
  const e = db.prepare('SELECT id, placeId, holderId, parentId FROM world_entities WHERE id=?').get(entityId);
  if (!e) return null;
  const res = evaluateEntityWetness(db, e, at);
  db.prepare(`INSERT INTO world_surface_states(entityId, wetness, updatedAt) VALUES(?,?,?)
    ON CONFLICT(entityId) DO UPDATE SET wetness=excluded.wetness, updatedAt=excluded.updatedAt`)
    .run(entityId, res.wetness, at);
  return res;
}

function settleFloorEntities(db, at, sheltered = false) {
  if (!hasTable(db, 'world_entities')) return;
  const rows = db.prepare(`SELECT e.id, e.placeId, e.holderId, e.parentId FROM world_entities e
    WHERE e.placeId IS NOT NULL AND e.holderId IS NULL AND e.parentId IS NULL`).all();
  for (const row of rows) {
    if (isPlaceSheltered(db, row.placeId) === sheltered) {
      settleEntitySurface(db, row.id, at);
    }
  }
}

export function applyWeatherSpan(db, { effectId, kind, startAt, endAt, active, at, intensity = 100 }) {
  if (!db.isTransaction) throw Error('TRANSACTION_REQUIRED');
  const pack = customPack(db);
  const rule = pack && packWeather(pack, kind);
  if (pack ? !rule : !WEATHER_KINDS.has(kind)) return false;
  ensureEnvironmentTables(db);
  if (pack && active && db.prepare(`SELECT 1 FROM world_weather_spans
      WHERE spanId<>? AND startAt<? AND endAt>? LIMIT 1`).get(effectId, endAt, startAt)) return false;
  if ((pack ? rule.wetDeltaPerHour : kind === 'rain') && isEnvironmentEnabled(db)) {
    settleFloorEntities(db, at, !!rule?.shelteredOnly);
  }
  if (active) {
    db.prepare(`INSERT OR IGNORE INTO world_weather_spans(spanId, kind, startAt, endAt, intensity, sourceEffectId)
      VALUES(?,?,?,?,?,?)`).run(effectId, kind, startAt, endAt, intensity, effectId);
  }
  return true;
}

// A full period contributes the same integral at every phase. Only the
// remainder can straddle the origin. Work is O(curve length), not O(ticks).
function curveIntegral(start, duration, period, curve) {
  const cycles = Math.floor(duration / period);
  const from = phaseOffset(start, period);
  const to = from + duration % period;
  let total = 0;
  for (const { startSec, endSec, sleepFactor } of curve) {
    const overlap = shift => Math.max(0, Math.min(to, endSec + shift) - Math.max(from, startSec + shift));
    total += (cycles * (endSec - startSec) + overlap(0) + overlap(period)) * sleepFactor;
  }
  return total;
}

function naturalSleep(start, end, config) {
  const duration = end - start;
  if (config?.cycleMode === 'perpetual_day') return duration * 0.5;
  if (config?.cycleMode === 'perpetual_night') return duration;
  if (config?.cycleMode === 'custom_cycle') {
    return curveIntegral(start, duration, config.cycleSeconds, config.lightCurve);
  }
  // Local civil time, as in solarCycle. Integrate actual wall-clock edges
  // for sleep windows; collapse intervening full days on long projections.
  const localDay = tick => {
    const d = new Date(tick * 1000);
    d.setHours(0, 0, 0, 0);
    return d;
  };
  const first = localDay(start), last = localDay(end);
  const discount = day => {
    const edge = (h, m) => Math.min(end, Math.max(start, new Date(day).setHours(h, m, 0, 0) / 1000));
    return (edge(7, 30) - edge(5, 30) + edge(19, 30) - edge(17, 30)) * 0.2 + (edge(17, 30) - edge(7, 30)) * 0.5;
  };
  if (+first === +last) return duration - discount(first);
  const days = Math.round(((last - first) / 1000 + (first.getTimezoneOffset() - last.getTimezoneOffset()) * 60) / 86400);
  return duration - discount(first) - discount(last) - (days - 1) * (4 * 0.2 + 10 * 0.5) * 3600;
}

function sleepSegmentEfficiency({ lit, anyLampLit, lightLevel }) {
  if (!lit) return 1.0;
  if (anyLampLit || lightLevel === 'bright') return 0.5;
  if (lightLevel === 'dim') return 0.8;
  return 1.0;
}

// Legacy receipts describe the room light, not separate switch positions.
// Preserve the original interpretation and summation for actual sleep actions
// (material caps a single sleep at 86400 seconds), including blackout edges.
function legacySleep(db, placeId, start, end, events, env) {
  const cuts = new Set(solarBoundariesBetween(start, end, true));
  for (const ev of events) {
    if (ev.at > start && ev.at < end) cuts.add(ev.at);
  }
  const sortedCuts = [...cuts].sort((a, b) => a - b);

  const blackout = hasTable(db, 'mat_blackouts')
    ? !!db.prepare('SELECT 1 FROM mat_blackouts WHERE place=?').get(placeId)
    : false;

  let eventIndex = 0;
  const stateAt = a => {
    const solar = solarCycle(a);
    if (events.length === 0) {
      return { lit: !blackout && (solar.naturalLit || env.anyLampLit), anyLampLit: env.anyLampLit, lightLevel: solar.lightLevel };
    }
    if (a < events[0].at) {
      const first = events[0];
      if (first.change === 'off') {
        const anyLampLit = !solar.naturalLit || !String(first.sourceId ?? '').startsWith('env:');
        return { lit: true, anyLampLit, lightLevel: solar.lightLevel };
      }
      const fromBlackout = String(first.sourceId ?? '').startsWith('env:expire:');
      return { lit: !fromBlackout && solar.naturalLit, anyLampLit: false, lightLevel: solar.lightLevel };
    }
    while (events[eventIndex + 1]?.at <= a) eventIndex++;
    const last = events[eventIndex];
    if (last.change === 'off') {
      const fromBlackout = String(last.sourceId ?? '').startsWith('env:apply:') || blackout;
      return { lit: !fromBlackout && solar.naturalLit, anyLampLit: false, lightLevel: solar.lightLevel };
    }
    const anyLampLit = !solar.naturalLit || !String(last.sourceId ?? '').startsWith('env:') || env.anyLampLit;
    return { lit: true, anyLampLit, lightLevel: solar.lightLevel };
  };

  let weighted = 0;
  let firstState = null;
  for (let i = 0; i < sortedCuts.length - 1; i++) {
    const a = sortedCuts[i];
    const b = sortedCuts[i + 1];
    if (a >= b) continue;
    const st = stateAt(a);
    if (!firstState) firstState = st;
    weighted += sleepSegmentEfficiency(st) * (b - a);
  }
  const startState = firstState ?? stateAt(start);
  return {
    factor: weighted / (end - start),
    litAtStart: !!startState.lit,
    anyLampLitAtStart: !!startState.anyLampLit,
  };
}

export function sleepLightFactor(db, placeId, start, end, envConfig = customPack(db)?.environment) {
  const env = placeId && Number.isSafeInteger(start) && evaluatePlaceEnvironment(db, placeId, start, envConfig);
  if (!env?.enabled || !Number.isSafeInteger(end) || end <= start) {
    return { factor: 1, litAtStart: !!env?.lit, anyLampLitAtStart: !!env?.anyLampLit };
  }

  const events = hasTable(db, 'mat_environment')
    ? db.prepare(`SELECT sourceId, change, at FROM mat_environment
        WHERE place=? AND change IN ('on','off') AND at > ? AND at < ?
        ORDER BY at ASC, rowid ASC`).all(placeId, start, end)
    : [];
  if ((!envConfig || envConfig.cycleMode === 'solar_24h') && end - start <= 86400) {
    return legacySleep(db, placeId, start, end, events, env);
  }

  // Only committed lamp and outage edges split the integral. Project the two
  // independent switches back to the start, then replay once in receipt order.
  const outage = ev => ev.sourceId.startsWith('env:apply:') || ev.sourceId.startsWith('env:expire:');
  const firstOutage = events.find(outage);
  const firstSwitch = events.find(ev => !outage(ev));
  let blackout = firstOutage ? firstOutage.sourceId.startsWith('env:expire:') : hasTable(db, 'mat_blackouts') &&
    !!db.prepare('SELECT 1 FROM mat_blackouts WHERE place=?').get(placeId);
  let lamp = firstSwitch ? firstSwitch.change === 'off' : env.anyLampLit;
  const litAtStart = !blackout && (lamp || env.naturalLit);
  const anyLampLitAtStart = lamp;
  let cursor = start;
  let weighted = 0;
  function integrate(until) {
    if (until <= cursor) return;
    weighted += blackout ? until - cursor : lamp ? (until - cursor) * 0.5 : naturalSleep(cursor, until, envConfig);
    cursor = until;
  }
  for (const event of events) {
    integrate(event.at);
    if (outage(event)) blackout = event.sourceId.startsWith('env:apply:');
    else lamp = event.change === 'on';
  }
  integrate(end);
  return { factor: weighted / (end - start), litAtStart, anyLampLitAtStart };
}
