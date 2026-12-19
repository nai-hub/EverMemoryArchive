// G11 temperature-sensation pilot. This module contains only deterministic,
// versioned rules and the I03/I08 visibility filter; persisted authority stays
// in the material/world transaction.
export const temperatureRule = 1;
export const temperatureRange = Object.freeze({ min: -3600, max: 3600, initial: 0 });

const environments = new Set(['cold', 'mild', 'hot']);
const sensations = new Set(['cold', 'comfortable', 'hot']);
const integer = n => Number.isSafeInteger(n);
const clamp = n => Math.min(temperatureRange.max, Math.max(temperatureRange.min, n));

export const validTemperature = value => environments.has(value);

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
