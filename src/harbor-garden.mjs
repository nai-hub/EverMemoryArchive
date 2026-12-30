// One plot with access to water. The plot holds one seed between crops.
// Growth is a projection of the world clock. Only the selected action changes
// the stored state, so time away can mature at most the one existing plant.
const encode = (sownAt, wateredAt) => JSON.stringify({ seed: sownAt === null, sownAt, wateredAt });
export const emptyBed = encode(null, null);

export function gardenAt(state, tick) {
  let plot;
  try { plot = JSON.parse(state); } catch { return null; }
  const { sownAt, wateredAt } = plot ?? {};
  const valid = at => Number.isSafeInteger(at) && at >= 0;
  if (!valid(tick) || state !== encode(sownAt, wateredAt)) return null;
  if (sownAt !== null && (!valid(sownAt) || sownAt > tick)) return null;
  if (wateredAt !== null && (sownAt === null || !valid(wateredAt) || wateredAt < sownAt || wateredAt > tick)) return null;

  if (sownAt === null) return {
    garden: { stage: 'empty', remainingSeconds: 0 }, summary: '花圃里留着一粒海风花种。',
    kind: 'sow', label: '种下海风花', next: encode(tick, null), message: '种子埋好了，记得给它浇水。'
  };
  if (wateredAt === null) return {
    garden: { stage: 'seeded', remainingSeconds: 0 }, summary: '种子还在干土里，等你来浇水。',
    kind: 'water', label: '给海风花浇水', next: encode(sownAt, tick), message: '水渗进泥土，冒出了一点新绿。'
  };
  const remainingSeconds = Math.max(0, 30 - (tick - wateredAt));
  if (remainingSeconds > 0) {
    const sprout = remainingSeconds > 15;
    return { garden: { stage: sprout ? 'sprout' : 'bud', remainingSeconds },
      summary: sprout ? '海风花长出了两片嫩叶。' : '花苞鼓了起来，快开花了。' };
  }
  return {
    garden: { stage: 'bloom', remainingSeconds }, summary: '海风花开了，可以带一朵回家。',
    kind: 'harvest', label: '采摘海风花', next: emptyBed, message: '海风花已放入背包，花圃里留了一粒种子。'
  };
}
