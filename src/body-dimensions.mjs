// G11 temperature-sensation pilot + UX05 versioned body rules. This module
// contains only deterministic, versioned rules and the I03/I08 visibility filter;
// persisted authority stays in the material/world transaction.
export const temperatureRule = 1;
export const temperatureRange = Object.freeze({ min: -3600, max: 3600, initial: 0 });

export const BODY_SCALE = 360;
export const BODY_MAX = 3600;
export const BODY_MODERATE = 1200;
export const BODY_HIGH = 2400;

export const bodyRules = Object.freeze({
  1: Object.freeze({
    rule: 1,
    scale: 1,
    max: BODY_MAX,
    moderate: BODY_MODERATE,
    high: BODY_HIGH,
    clampDt: 3600,
    hungerRate: 1,
    thirstRate: 1,
    fatigueRate: 1,
    restRate: -2,
    sleepRate: -4,
    eatRecovery: 1500,
    drinkRecovery: 1500,
  }),
  2: Object.freeze({
    rule: 2,
    scale: BODY_SCALE,
    max: BODY_MAX,
    moderate: BODY_MODERATE,
    high: BODY_HIGH,
    clampDt: null,
    hungerSubRate: 48,
    thirstSubRate: 80,
    fatigueSubRate: 16,
    restSubRate: -30,
    sleepSubRate: -45,
    eatRecovery: 1440,
    drinkRecovery: 1600,
  }),
});

const environments = new Set(['cold', 'mild', 'hot']);
const sensations = new Set(['cold', 'comfortable', 'hot']);
const integer = n => Number.isSafeInteger(n);
const clamp = n => Math.min(temperatureRange.max, Math.max(temperatureRange.min, n));
const clampBody = n => Math.min(BODY_MAX, Math.max(0, n));

export const validTemperature = value => environments.has(value);
export const validBodyRule = rule => rule === 1 || rule === 2;
export const bodyLevel = n => n < BODY_MODERATE ? 'low' : n < BODY_HIGH ? 'moderate' : 'high';

function stepSubDimension(unit0, rem0, dt, rateSub, instantDeltaUnits) {
  const MAX_SUB = BODY_MAX * BODY_SCALE;
  let total = unit0 * BODY_SCALE + rem0;
  if (dt > 0 && rateSub !== 0) {
    if (rateSub > 0) {
      const cap = Math.ceil(MAX_SUB / rateSub);
      total = dt >= cap ? MAX_SUB : Math.min(MAX_SUB, total + dt * rateSub);
    } else {
      const absRate = -rateSub;
      const cap = Math.ceil(MAX_SUB / absRate);
      total = dt >= cap ? 0 : Math.max(0, total - dt * absRate);
    }
  }
  if (instantDeltaUnits !== 0) {
    total = Math.min(MAX_SUB, Math.max(0, total + instantDeltaUnits * BODY_SCALE));
  }
  return [Math.floor(total / BODY_SCALE), total % BODY_SCALE];
}

export function applyBodyElapsed(b, subState, at, effect) {
  if (!b || !validBodyRule(b.rule) || !integer(at) || !integer(b.at) || at < b.at) {
    throw Error('INVALID_BODY_BOUNDARY');
  }
  if (b.rule === 1) {
    const dt = clampBody(at - b.at);
    const rate = effect === 'rest' ? -2 : effect === 'sleep' ? -4 : 1;
    return {
      body: {
        ...b,
        at,
        hunger: clampBody(b.hunger + dt - (effect === 'eat' ? 1500 : 0)),
        thirst: clampBody(b.thirst + dt - (effect === 'drink' ? 1500 : 0)),
        fatigue: clampBody(b.fatigue + dt * rate),
      },
      sub: null,
    };
  }
  const r = bodyRules[2];
  const hSub0 = subState?.hungerSub ?? 0;
  const tSub0 = subState?.thirstSub ?? 0;
  const fSub0 = subState?.fatigueSub ?? 0;
  if (![hSub0, tSub0, fSub0].every(v => integer(v) && v >= 0 && v < BODY_SCALE)) {
    throw Error('INVALID_BODY_SUBSTATE');
  }
  const dt = at - b.at;
  const fRate = effect === 'rest' ? r.restSubRate : effect === 'sleep' ? r.sleepSubRate : r.fatigueSubRate;
  const [hunger, hungerSub] = stepSubDimension(b.hunger, hSub0, dt, r.hungerSubRate, effect === 'eat' ? -r.eatRecovery : 0);
  const [thirst, thirstSub] = stepSubDimension(b.thirst, tSub0, dt, r.thirstSubRate, effect === 'drink' ? -r.drinkRecovery : 0);
  const [fatigue, fatigueSub] = stepSubDimension(b.fatigue, fSub0, dt, fRate, 0);
  return {
    body: { ...b, at, hunger, thirst, fatigue },
    sub: { rule: 2, hungerSub, thirstSub, fatigueSub },
  };
}

// Unit: thermal-load units. Cold/hot add one signed unit per certified world
// second; mild returns toward neutral by two. Saturation makes arbitrarily long
// certified intervals a single bounded calculation rather than tick jobs.
export function applyTemperature(value, from, until, environment) {
  if (!integer(value) || value < temperatureRange.min || value > temperatureRange.max ||
      !integer(from) || !integer(until) || from < 0 || until < from || !validTemperature(environment)) {
    throw Error('INVALID_TEMPERATURE_BOUNDARY');
  }
  const elapsed = until - from;
  if (environment === 'cold') return clamp(value - elapsed);
  if (environment === 'hot') return clamp(value + elapsed);
  if (value > 0) return Math.max(0, value - elapsed * 2);
  return Math.min(0, value + elapsed * 2);
}

export function temperatureSignal(value) {
  if (!integer(value) || value < temperatureRange.min || value > temperatureRange.max) {
    throw Error('INVALID_TEMPERATURE_VALUE');
  }
  return value <= -1200 ? 'cold' : value >= 1200 ? 'hot' : 'comfortable';
}

// Only documented, own enumerable data properties cross into cognition. This
// deliberately ignores unknown future dimensions, accessors and precise values.
export function visibleDimensions(body) {
  if (!body || typeof body !== 'object') return {};
  const descriptor = Object.getOwnPropertyDescriptor(body, 'temperature');
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value') || !sensations.has(descriptor.value)) return {};
  return { temperature: descriptor.value };
}
