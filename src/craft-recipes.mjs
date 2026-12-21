// Pure deterministic four-layer cooking synthesis engine (emaSeaside subset).
// Zero LLM calls, zero prompt spoilers (P03/P08).

import { defaultTagsFor, getDef } from './item-catalog.mjs';

export const SEASIDE_COOKBOOK_PAGES = Object.freeze([
  '【海边小厨杂记】海盐小灶台适合煎烤与慢炖；陶土茶壶需要用清水搭配花果或草叶慢煮。切记不要往茶壶里放鱼干、饭团或面包，也别把贝壳或书本丢进锅里。',
  '【热薄荷茶】用陶土茶壶煮制：取露台采收的新鲜薄荷叶与清水一同入壶，慢煮出清冽香气。海风微凉或下雨天喝上一杯，整个人都会暖和舒畅起来。',
  '【海鲜烤饭团】用海盐小灶台烹制：将蟹肉饭团与鱼干或海藻同烤，直到米粒表面微焦金黄，海味的鲜香会渗进饭团里。',
  '【香甜烤苹果】用海盐小灶台烹制：直接放入苹果烘烤至软糯多汁，就会溢出焦糖般的甜香。若想自己试试手气，也可以把水果、面包或手边食材放进灶台或茶壶搭配。',
]);

const ALIAS_MATERIALS = Object.freeze([
  { id: 'water_bucket', aliases: ['饮水桶', '补给饮用水', '一壶凉水', '玻璃水壶', '蓝杯', '白杯', '饮水'], tags: ['water', 'liquid', 'potable'] },
  { id: 'fresh_mint', aliases: ['新鲜薄荷叶', '薄荷叶'], tags: ['edible', 'herb', 'mint', 'aromatic'] },
  { id: 'apple', aliases: ['一筐苹果', '苹果'], tags: ['edible', 'fruit', 'culinary_fruit', 'apple', 'sweet'] },
  { id: 'crab_riceball', aliases: ['蟹肉饭团', '补给饭团', '饭团'], tags: ['edible', 'grain', 'rice', 'staple', 'savory'] },
  { id: 'cream_bread', aliases: ['奶油面包', '面包'], tags: ['edible', 'grain', 'bread', 'baked', 'sweet'] },
  { id: 'dried_fish', aliases: ['鱼干', '海鱼', '海鲜'], tags: ['edible', 'seafood', 'fish', 'savory'] },
  { id: 'seaweed', aliases: ['海藻', '海带'], tags: ['edible', 'seafood', 'seaweed', 'vegetable', 'savory'] },
  { id: 'seashell', aliases: ['浅粉色扇贝壳', '贝壳'], tags: ['hard_inedible', 'shell'] },
]);

const RECOGNIZABLE_TAG = new Set(['water', 'edible', 'hard_inedible']);
const GENERIC_CUSTOM_DEFS = new Set(['food.custom', 'ingredient.custom', 'water.custom', 'item.custom', 'object.solid']);

const RECIPES = Object.freeze([
  {
    priority: 10,
    tier: 'dubious',
    id: 'dubious_rock_hard',
    defId: 'dish.dubious_rock_hard',
    name: '硬邦邦的奇怪锅物',
    appliances: ['kitchen-stove', 'tea-kettle'],
    affordances: ['cook', 'brew'],
    formula: { rule: 'any_tag', requireTags: ['hard_inedible'], minInputs: 1, maxInputs: 3 },
    output: {
      kind: 'food',
      portions: 1,
      recovery: 100,
      temperatureDelta: 0,
      quality: 'dubious',
      flavor: JSON.stringify(['hard', 'gritty', 'bland']),
      sensation: '结成硬块且带着砂砾般的硌牙感，几乎嚼不动。',
      feedback: '混入了坚硬不能嚼的东西，勉强做出一团硬邦邦、几乎没法下咽的锅物。',
    },
  },
  {
    priority: 20,
    tier: 'dubious',
    id: 'dubious_kettle_clash',
    defId: 'dish.dubious_kettle_clash',
    name: '奇怪的浑浊热汤',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: { rule: 'kettle_with_clash', requireTags: ['water'], anyForbiddenTags: ['seafood', 'meat', 'bread', 'rice'], minInputs: 2, maxInputs: 3 },
    output: {
      kind: 'water',
      portions: 1,
      recovery: 150,
      temperatureDelta: 0,
      quality: 'dubious',
      flavor: JSON.stringify(['fishy', 'murky', 'sour']),
      sensation: '浑浊发涩的汤汁里浮着奇怪的腥气，口感糊腻。',
      feedback: '茶壶里冒出一股怪味，煮出来的汤汁又腥又浑浊，让人直皱眉头。',
    },
  },
  {
    priority: 100,
    tier: 'signature',
    id: 'hot_mint_tea',
    defId: 'dish.hot_mint_tea',
    name: '热薄荷茶',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: { rule: 'exact_tags', allOf: ['mint', 'water'], allowExtraUnique: false, minInputs: 2, maxInputs: 3 },
    output: {
      kind: 'water',
      portions: 2,
      recovery: 1500,
      temperatureDelta: 240,
      quality: 'fine',
      flavor: JSON.stringify(['cool_mint', 'herbal', 'mild_bitter']),
      sensation: '温热清冽的茶汤带着微辛的薄荷凉意，入喉清爽。',
      feedback: '清冽的薄荷香气随热气散开，煮出了一壶热薄荷茶。',
    },
  },
  {
    priority: 110,
    tier: 'signature',
    id: 'seafood_grilled_riceball',
    defId: 'dish.seafood_grilled_riceball',
    name: '海鲜烤饭团',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: { rule: 'exact_tags', allOf: ['rice', 'seafood'], allowExtraUnique: false, minInputs: 2, maxInputs: 3 },
    output: {
      kind: 'food',
      portions: 2,
      recovery: 1500,
      temperatureDelta: 180,
      quality: 'fine',
      flavor: JSON.stringify(['savory', 'umami', 'toasted']),
      sensation: '表层微焦酥脆，内里米粒软糯，带着海风般的咸鲜味。',
      feedback: '米粒表面烤得微焦金黄，海味的鲜香渗进了饭团里，做成了海鲜烤饭团。',
    },
  },
  {
    priority: 120,
    tier: 'signature',
    id: 'baked_apple',
    defId: 'dish.baked_apple',
    name: '香甜烤苹果',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: { rule: 'exact_tags', allOf: ['apple'], allowExtraUnique: false, minInputs: 1, maxInputs: 3 },
    output: {
      kind: 'food',
      portions: 2,
      recovery: 1450,
      temperatureDelta: 150,
      quality: 'fine',
      flavor: JSON.stringify(['sweet', 'caramelized', 'fruity']),
      sensation: '果肉温热绵软，带有微酸的焦糖甜香。',
      feedback: '苹果烤得软糯多汁，溢出了浓郁的焦糖果香，烤好了香甜烤苹果。',
    },
  },
  {
    priority: 200,
    tier: 'category',
    id: 'fruit_herb_tea',
    defId: 'dish.fruit_herb_tea',
    name: '花果草本热茶',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['water', 'fruit', 'herb'],
      allowedTags: ['water', 'liquid', 'potable', 'edible', 'fruit', 'culinary_fruit', 'apple', 'sweet', 'herb', 'mint', 'aromatic'],
      minInputs: 3,
      maxInputs: 3,
    },
    output: {
      kind: 'water',
      portions: 2,
      recovery: 1350,
      temperatureDelta: 200,
      quality: 'normal',
      flavor: JSON.stringify(['fruity', 'herbal', 'mild_sweet']),
      sensation: '温润顺口的热茶，前调是果酸微甜，尾韵带点草叶清气。',
      feedback: '果甜和草叶香搭在一起，煮出了一壶温和顺口的花果草本热茶。',
    },
  },
  {
    priority: 210,
    tier: 'category',
    id: 'warm_fruit_tea',
    defId: 'dish.warm_fruit_tea',
    name: '温热果茶',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['water', 'fruit'],
      allowedTags: ['water', 'liquid', 'potable', 'edible', 'fruit', 'culinary_fruit', 'apple', 'sweet'],
      minInputs: 2,
      maxInputs: 3,
    },
    output: {
      kind: 'water',
      portions: 2,
      recovery: 1280,
      temperatureDelta: 180,
      quality: 'normal',
      flavor: JSON.stringify(['sweet', 'tart', 'fruity']),
      sensation: '微酸带甜的温热果饮，口感清亮。',
      feedback: '煮出了一壶带着微酸果香的温热果茶。',
    },
  },
  {
    priority: 220,
    tier: 'category',
    id: 'herbal_infusion',
    defId: 'dish.herbal_infusion',
    name: '清香草本热饮',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['water', 'herb'],
      allowedTags: ['water', 'liquid', 'potable', 'edible', 'herb', 'aromatic'],
      minInputs: 2,
      maxInputs: 3,
    },
    output: {
      kind: 'water',
      portions: 2,
      recovery: 1220,
      temperatureDelta: 180,
      quality: 'normal',
      flavor: JSON.stringify(['herbal', 'mild', 'earthy']),
      sensation: '淡雅清苦的草本热水，喝起来轻盈温和。',
      feedback: '热水中浸出了淡淡的草本清香，泡成了清香草本热饮。',
    },
  },
  {
    priority: 230,
    tier: 'category',
    id: 'simmered_fruit',
    defId: 'dish.simmered_fruit',
    name: '慢炖水果拼盘',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['fruit'],
      allowedTags: ['edible', 'fruit', 'culinary_fruit', 'apple', 'sweet', 'herb', 'mint', 'aromatic'],
      minInputs: 1,
      maxInputs: 3,
    },
    output: {
      kind: 'food',
      portions: 1,
      recovery: 1200,
      temperatureDelta: 120,
      quality: 'normal',
      flavor: JSON.stringify(['sweet', 'soft', 'fruity']),
      sensation: '果块炖煮得偏软多汁，甜味柔和。',
      feedback: '水果在锅里炖得温热绵软，盛出了一份慢炖水果拼盘。',
    },
  },
  {
    priority: 240,
    tier: 'category',
    id: 'seafood_skewer_or_soup',
    defId: 'dish.seafood_dish',
    name: '海味小炒',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['seafood'],
      allowedTags: ['edible', 'seafood', 'fish', 'seaweed', 'vegetable', 'herb', 'mint', 'aromatic', 'savory', 'water', 'liquid', 'potable'],
      minInputs: 1,
      maxInputs: 3,
    },
    output: {
      kind: 'food',
      portions: 1,
      recovery: 1260,
      temperatureDelta: 150,
      quality: 'normal',
      flavor: JSON.stringify(['savory', 'briny', 'warm']),
      sensation: '带海盐咸鲜的热菜，质地扎实。',
      feedback: '简单煎煮了一盘带海风咸鲜味的海味小炒。',
    },
  },
  {
    priority: 245,
    tier: 'category',
    id: 'fruit_baked_pastry',
    defId: 'dish.fruit_baked_pastry',
    name: '果香烘烤点心',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['baked', 'fruit'],
      allowedTags: ['edible', 'grain', 'bread', 'baked', 'sweet', 'fruit', 'culinary_fruit', 'apple', 'herb', 'mint', 'aromatic'],
      minInputs: 2,
      maxInputs: 3,
    },
    output: {
      kind: 'food',
      portions: 2,
      recovery: 1300,
      temperatureDelta: 140,
      quality: 'normal',
      flavor: JSON.stringify(['sweet', 'baked', 'fruity']),
      sensation: '外层微酥，果肉与面香交织，略带烘焙麦香。',
      feedback: '面包和苹果一起烤得酥软香甜，做成了果香烘烤点心。',
    },
  },
  {
    priority: 250,
    tier: 'category',
    id: 'toasted_grain_plate',
    defId: 'dish.toasted_grain_plate',
    name: '热烤主食拼盘',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['grain'],
      allowedTags: ['edible', 'grain', 'rice', 'bread', 'baked', 'staple', 'savory', 'sweet', 'herb', 'aromatic'],
      minInputs: 1,
      maxInputs: 3,
    },
    output: {
      kind: 'food',
      portions: 1,
      recovery: 1220,
      temperatureDelta: 120,
      quality: 'normal',
      flavor: JSON.stringify(['toasted', 'grain', 'mild']),
      sensation: '热乎扎实的主食质地，微带焦香。',
      feedback: '把主食重新烘热并搭了点手边风味，端出了一份热烤主食拼盘。',
    },
  },
  {
    priority: 260,
    tier: 'category',
    id: 'warm_boiled_water',
    defId: 'dish.warm_water',
    name: '温热白开水',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['water'],
      allowedTags: ['water', 'liquid', 'potable'],
      minInputs: 1,
      maxInputs: 3,
    },
    output: {
      kind: 'water',
      portions: 1,
      recovery: 1200,
      temperatureDelta: 160,
      quality: 'normal',
      flavor: JSON.stringify(['clean', 'warm', 'mild']),
      sensation: '温度刚刚好的清澈白开水，喝下去喉咙和胃里都很舒坦。',
      feedback: '茶壶里冒出细密的热气，烧好了一壶温热白开水。',
    },
  },
  {
    priority: 999,
    tier: 'dubious',
    id: 'dubious_mishmash',
    defId: 'dish.dubious_mishmash',
    name: '可疑的黑暗料理',
    appliances: ['kitchen-stove', 'tea-kettle'],
    affordances: ['cook', 'brew'],
    formula: { rule: 'fallback', minInputs: 1, maxInputs: 3 },
    output: {
      kind: 'food',
      portions: 1,
      recovery: 150,
      temperatureDelta: 0,
      quality: 'dubious',
      flavor: JSON.stringify(['scorched', 'muddy', 'bitter']),
      sensation: '糊成一团且泛着焦苦味，口感粘腻古怪。',
      feedback: '锅里糊成一团说不清颜色的东西，散发着古怪的焦糊味，勉强能吃但几乎填不饱肚子。',
    },
  },
]);

export function resolveCookingMaterial(entity) {
  if (!entity || typeof entity !== 'object') return null;
  if (entity.fixed) return { tags: ['non_cookable'], materialKey: `non:${entity.id ?? entity.defId}` };

  const def = getDef(entity.defId);
  if (entity.isVessel || def?.category === 'vessel') {
    return {
      tags: ['water', 'liquid', 'potable'],
      materialKey: 'water_bucket',
    };
  }

  let tags = Array.isArray(entity.tags) && entity.tags.length
    ? [...entity.tags]
    : defaultTagsFor(entity.defId);

  if (!tags.includes('non_cookable') && GENERIC_CUSTOM_DEFS.has(entity.defId) && typeof entity.name === 'string') {
    const aliasMatch = ALIAS_MATERIALS.find(m => m.aliases.includes(entity.name.trim()));
    if (aliasMatch) {
      tags = [...aliasMatch.tags];
      return { tags, materialKey: aliasMatch.id };
    }
  }

  const materialKey = entity.defId && !GENERIC_CUSTOM_DEFS.has(entity.defId)
    ? (tags.includes('water') ? 'water_bucket' : entity.defId)
    : tags.slice().sort().join(',');

  return { tags, materialKey };
}

function normalizeAppliance({ applianceId, applianceDefId, affordance }) {
  if (applianceId === 'tea-kettle' || applianceDefId === 'fixture.cookware.kettle' || affordance === 'brew') {
    return 'tea-kettle';
  }
  return 'kitchen-stove';
}

export function evaluateCraft({ applianceId, applianceDefId, affordance, items }) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 3) {
    return { ok: false, reasonCode: 'INVALID_ARGUMENT' };
  }
  if (affordance !== 'cook' && affordance !== 'brew') {
    return { ok: false, reasonCode: 'INCOMPATIBLE' };
  }
  const appliance = normalizeAppliance({ applianceId, applianceDefId, affordance });
  if ((appliance === 'tea-kettle' && affordance !== 'brew') || (appliance === 'kitchen-stove' && affordance !== 'cook')) {
    return { ok: false, reasonCode: 'INCOMPATIBLE' };
  }

  // Count required portions per entity ID to prevent duplicate-ref overdraw.
  const counts = new Map();
  const mats = [];
  for (const item of items) {
    if (!item || typeof item.id !== 'string') return { ok: false, reasonCode: 'INVALID_ARGUMENT' };
    const mat = resolveCookingMaterial(item);
    if (!mat || mat.tags.includes('non_cookable')) {
      return { ok: false, reasonCode: 'INCOMPATIBLE' };
    }
    if (!mat.tags.some(t => RECOGNIZABLE_TAG.has(t))) {
      return { ok: false, reasonCode: 'INCOMPATIBLE' };
    }
    const nextCount = (counts.get(item.id) ?? 0) + 1;
    counts.set(item.id, nextCount);
    const available = Number.isSafeInteger(item.availablePortions) ? item.availablePortions : 0;
    if (available < nextCount) {
      return { ok: false, reasonCode: 'INSUFFICIENT_QUANTITY' };
    }
    mats.push(mat);
  }

  const allTags = new Set(mats.flatMap(m => m.tags));
  const hasWater = mats.some(m => m.tags.includes('water'));
  const hasNonWater = mats.some(m => !m.tags.includes('water'));
  if (appliance === 'tea-kettle' && !hasWater) {
    return { ok: false, reasonCode: 'INCOMPATIBLE' };
  }
  if (appliance === 'kitchen-stove' && hasWater && !hasNonWater) {
    return { ok: false, reasonCode: 'INCOMPATIBLE' };
  }

  const uniqueMap = new Map();
  for (const m of mats) {
    if (!uniqueMap.has(m.materialKey)) uniqueMap.set(m.materialKey, m);
  }
  const uniqueMats = [...uniqueMap.values()];

  for (const recipe of RECIPES) {
    if (!recipe.appliances.includes(appliance) || !recipe.affordances.includes(affordance)) continue;
    const f = recipe.formula;
    if (mats.length < f.minInputs || mats.length > f.maxInputs) continue;

    let matched = false;
    if (f.rule === 'any_tag') {
      matched = f.requireTags.some(t => allTags.has(t));
    } else if (f.rule === 'kettle_with_clash') {
      matched = f.requireTags.every(t => allTags.has(t)) && f.anyForbiddenTags.some(t => allTags.has(t));
    } else if (f.rule === 'exact_tags') {
      const hasAll = f.allOf.every(t => allTags.has(t));
      const exactSet = uniqueMats.every(m => f.allOf.some(t => m.tags.includes(t)));
      matched = hasAll && (f.allowExtraUnique || exactSet);
    } else if (f.rule === 'subset_tags') {
      const hasAll = f.requireAll.every(t => allTags.has(t));
      const allowed = new Set(f.allowedTags);
      const subsetOk = mats.every(m => m.tags.every(t => allowed.has(t)));
      matched = hasAll && subsetOk;
    } else if (f.rule === 'fallback') {
      matched = true;
    }

    if (matched) {
      return {
        ok: true,
        recipeId: recipe.id,
        tier: recipe.tier,
        output: {
          defId: recipe.defId,
          name: recipe.name,
          tier: recipe.tier,
          ...recipe.output,
        },
      };
    }
  }

  return { ok: false, reasonCode: 'INCOMPATIBLE' };
}

export function craftRecipeList() {
  return RECIPES;
}
