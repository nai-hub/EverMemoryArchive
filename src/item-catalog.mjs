// Versioned static entity definition catalog (defId -> traits, tags, salienceTier, defaults).
// Adding new items/fixtures only requires extending this catalog—no SQLite CHECK rebuilds.

export const ITEM_CATALOG_VERSION = 1;

const FREEZE = obj => Object.freeze(obj);

const FIXTURE_TEMPLATES = Object.freeze([
  Object.freeze({ id: 'seat', name: '座位设施', defaultCapacity: 1, maxCapacity: 16 }),
  Object.freeze({ id: 'planter', name: '植物盆栽', defaultCapacity: 1, maxCapacity: 16 }),
  Object.freeze({ id: 'vessel', name: '盛水容器', defaultCapacity: 1, maxCapacity: 16 }),
  Object.freeze({ id: 'storage', name: '收纳柜', defaultCapacity: 4, maxCapacity: 16 }),
  Object.freeze({ id: 'panel', name: '透明窗/隔板', defaultCapacity: 0, maxCapacity: 0 }),
  Object.freeze({ id: 'bed', name: '床铺', defaultCapacity: 1, maxCapacity: 2 }),
  Object.freeze({ id: 'lamp', name: '灯具', defaultCapacity: 1, maxCapacity: 1 }),
  Object.freeze({ id: 'desk', name: '书桌/工作台', defaultCapacity: 1, maxCapacity: 4 }),
  Object.freeze({ id: 'cookware', name: '厨具/茶具', defaultCapacity: 1, maxCapacity: 1 }),
  Object.freeze({ id: 'shelf', name: '公共书架', defaultCapacity: 8, maxCapacity: 16 }),
  Object.freeze({ id: 'noteboard', name: '公告留言板', defaultCapacity: 16, maxCapacity: 16 }),
]);

const VALID_TEMPLATES = new Set(FIXTURE_TEMPLATES.map(t => t.id));
const VALID_CONSUMABLE_KINDS = new Set(['food', 'water', 'ingredient']);

const dishDef = (defId, defaultName, kind, salienceTier = 1) => ({
  defId,
  category: kind,
  defaultName,
  fixed: false,
  salienceTier,
  traits: ['consumable'],
  consumable: { kind, stackable: true },
  defaultTags: kind === 'water' ? ['dish', 'prepared', 'beverage', 'non_cookable'] : ['dish', 'prepared', 'non_cookable'],
});

const RAW_DEFS = [
  // Seaside objects
  {
    defId: 'object.casement',
    category: 'panel',
    defaultName: '朝海的窗',
    fixed: true,
    salienceTier: 4,
    traits: ['container'],
    container: { shape: 'panel', defaultCapacity: 0, opened: false, transparent: true, acceptTags: [] },
    defaultTags: ['panel', 'window', 'non_cookable'],
  },
  {
    defId: 'object.cupboard',
    category: 'storage',
    defaultName: '木柜',
    fixed: true,
    salienceTier: 1,
    traits: ['container'],
    container: { shape: 'storage', defaultCapacity: 4, opened: false, transparent: false, acceptTags: null },
    defaultTags: ['furniture', 'storage', 'wood', 'non_cookable'],
  },
  {
    defId: 'vessel.glass_jug',
    category: 'vessel',
    defaultName: '玻璃水壶',
    fixed: false,
    salienceTier: 1,
    traits: ['vessel', 'consumable'],
    vessel: { defaultCapacity: 4 },
    consumable: { kind: 'water', stackable: true },
    defaultTags: ['vessel', 'water', 'liquid', 'potable'],
  },
  {
    defId: 'vessel.cup_blue',
    category: 'vessel',
    defaultName: '蓝杯',
    fixed: false,
    salienceTier: 1,
    traits: ['vessel', 'consumable'],
    vessel: { defaultCapacity: 1 },
    consumable: { kind: 'water', stackable: true },
    defaultTags: ['vessel', 'water', 'liquid', 'potable'],
  },
  {
    defId: 'vessel.cup_white',
    category: 'vessel',
    defaultName: '白杯',
    fixed: false,
    salienceTier: 1,
    traits: ['vessel', 'consumable'],
    vessel: { defaultCapacity: 1 },
    consumable: { kind: 'water', stackable: true },
    defaultTags: ['vessel', 'water', 'liquid', 'potable'],
  },

  // Seaside facilities
  {
    defId: 'fixture.seat.terrace_bench',
    category: 'fixture',
    defaultName: '露台长椅',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'seat', defaultCapacity: 1, affordances: ['sit'] },
    defaultTags: ['furniture', 'wood', 'seat', 'non_cookable'],
  },
  {
    defId: 'fixture.bed.pine_single',
    category: 'fixture',
    defaultName: '松木单人床',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'bed', defaultCapacity: 1, affordances: ['lie_down', 'get_up'] },
    defaultTags: ['furniture', 'wood', 'bed', 'non_cookable'],
  },
  {
    defId: 'fixture.lamp.bedside',
    category: 'fixture',
    defaultName: '暖光台灯',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'lamp', defaultCapacity: 1, affordances: ['switch_on', 'switch_off'], defaultState: { lit: true } },
    defaultTags: ['furniture', 'lamp', 'non_cookable'],
  },
  {
    defId: 'fixture.desk.study',
    category: 'fixture',
    defaultName: '临窗书桌',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'desk', defaultCapacity: 1, affordances: ['sit', 'stand'] },
    defaultTags: ['furniture', 'wood', 'desk', 'non_cookable'],
  },
  {
    defId: 'fixture.shelf.public',
    category: 'fixture',
    defaultName: '公共书架',
    fixed: true,
    salienceTier: 1,
    traits: ['container', 'fixture'],
    container: { shape: 'storage', defaultCapacity: 8, opened: true, alwaysOpen: true, transparent: false, acceptTags: ['book'] },
    fixture: { template: 'shelf', defaultCapacity: 8, affordances: ['leave_note'] },
    defaultTags: ['furniture', 'wood', 'shelf', 'non_cookable'],
  },
  {
    defId: 'fixture.cookware.stove',
    category: 'fixture',
    defaultName: '海盐小灶台',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'cookware', defaultCapacity: 1, affordances: ['cook', 'discard'] },
    defaultTags: ['furniture', 'cookware', 'non_cookable'],
  },
  {
    defId: 'fixture.cookware.kettle',
    category: 'fixture',
    defaultName: '陶土茶壶',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'cookware', defaultCapacity: 1, affordances: ['brew', 'discard'] },
    defaultTags: ['furniture', 'cookware', 'non_cookable'],
  },
  {
    defId: 'fixture.noteboard.square',
    category: 'fixture',
    defaultName: '灯塔公告留言板',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'noteboard', defaultCapacity: 16, affordances: ['post_note'] },
    defaultTags: ['furniture', 'noteboard', 'non_cookable'],
  },

  // Seaside items
  {
    defId: 'book.tide_notes',
    category: 'book',
    defaultName: '《潮池手记》',
    fixed: false,
    salienceTier: 1,
    traits: ['readable'],
    readable: { kind: 'book' },
    defaultTags: ['book', 'paper', 'non_cookable'],
  },
  {
    defId: 'book.lighthouse_keeper',
    category: 'book',
    defaultName: '《灯塔守夜人》',
    fixed: false,
    salienceTier: 1,
    traits: ['readable'],
    readable: { kind: 'book' },
    defaultTags: ['book', 'paper', 'non_cookable'],
  },
  {
    defId: 'book.seaside_cookbook',
    category: 'book',
    defaultName: '《海边小厨实用食谱》',
    fixed: false,
    salienceTier: 1,
    traits: ['readable'],
    readable: { kind: 'book' },
    defaultTags: ['book', 'paper', 'non_cookable'],
  },
  {
    defId: 'water.cool_pitcher',
    category: 'water',
    defaultName: '一壶凉水',
    fixed: false,
    salienceTier: 1,
    traits: ['consumable'],
    consumable: { kind: 'water', stackable: true },
    defaultTags: ['water', 'liquid', 'potable'],
  },
  {
    defId: 'water.bucket',
    category: 'water',
    defaultName: '饮水桶',
    fixed: false,
    salienceTier: 1,
    traits: ['consumable'],
    consumable: { kind: 'water', stackable: true },
    defaultTags: ['water', 'liquid', 'potable'],
  },
  {
    defId: 'food.butter_bread',
    category: 'food',
    defaultName: '奶油面包',
    fixed: false,
    salienceTier: 1,
    traits: ['consumable'],
    consumable: { kind: 'food', stackable: true },
    defaultTags: ['edible', 'grain', 'bread', 'baked', 'sweet'],
  },
  {
    defId: 'food.crab_onigiri',
    category: 'food',
    defaultName: '蟹肉饭团',
    fixed: false,
    salienceTier: 1,
    traits: ['consumable'],
    consumable: { kind: 'food', stackable: true },
    defaultTags: ['edible', 'grain', 'rice', 'staple', 'savory'],
  },
  {
    defId: 'food.apple_basket',
    category: 'food',
    defaultName: '一筐苹果',
    fixed: false,
    salienceTier: 1,
    traits: ['consumable'],
    consumable: { kind: 'food', stackable: true },
    defaultTags: ['edible', 'fruit', 'culinary_fruit', 'apple', 'sweet'],
  },
  {
    defId: 'herb.mint_plant',
    category: 'plant',
    defaultName: '薄荷盆栽',
    fixed: false,
    salienceTier: 1,
    traits: ['growable'],
    defaultTags: ['plant', 'herb', 'non_cookable'],
  },
  {
    defId: 'herb.fresh_mint_leaf',
    category: 'ingredient',
    defaultName: '新鲜薄荷叶',
    fixed: false,
    salienceTier: 2,
    traits: ['consumable'],
    consumable: { kind: 'ingredient', stackable: true },
    defaultTags: ['edible', 'herb', 'mint', 'aromatic'],
  },
  {
    defId: 'ingredient.seaweed',
    category: 'ingredient',
    defaultName: '海藻',
    fixed: false,
    salienceTier: 2,
    traits: ['consumable'],
    consumable: { kind: 'ingredient', stackable: true },
    defaultTags: ['edible', 'seafood', 'seaweed', 'vegetable', 'savory'],
  },
  {
    defId: 'ingredient.dried_fish',
    category: 'ingredient',
    defaultName: '鱼干',
    fixed: false,
    salienceTier: 2,
    traits: ['consumable'],
    consumable: { kind: 'ingredient', stackable: true },
    defaultTags: ['edible', 'seafood', 'fish', 'savory'],
  },
  {
    defId: 'loot.pink_shell',
    category: 'item',
    defaultName: '浅粉色扇贝壳',
    fixed: false,
    salienceTier: 3,
    traits: [],
    defaultTags: ['hard_inedible', 'shell', 'loot'],
  },
  {
    defId: 'loot.drift_bottle',
    category: 'item',
    defaultName: '漂流瓶',
    fixed: false,
    salienceTier: 3,
    traits: [],
    defaultTags: ['glass', 'bottle', 'loot', 'non_cookable'],
  },

  // 14 Seaside Cooking Synthesis outputs
  dishDef('dish.hot_mint_tea', '热薄荷茶', 'water', 1),
  dishDef('dish.seafood_grilled_riceball', '海鲜烤饭团', 'food', 1),
  dishDef('dish.baked_apple', '香甜烤苹果', 'food', 1),
  dishDef('dish.fruit_herb_tea', '花果草本热茶', 'water', 1),
  dishDef('dish.warm_fruit_tea', '温热果茶', 'water', 1),
  dishDef('dish.herbal_infusion', '清香草本热饮', 'water', 1),
  dishDef('dish.warm_water', '温热白开水', 'water', 1),
  dishDef('dish.simmered_fruit', '慢炖水果拼盘', 'food', 1),
  dishDef('dish.seafood_dish', '海味小炒', 'food', 1),
  dishDef('dish.fruit_baked_pastry', '果香烘烤点心', 'food', 1),
  dishDef('dish.toasted_grain_plate', '热烤主食拼盘', 'food', 1),
  dishDef('dish.dubious_rock_hard', '硬邦邦的奇怪锅物', 'food', 2),
  dishDef('dish.dubious_kettle_clash', '奇怪的浑浊热汤', 'water', 2),
  dishDef('dish.dubious_mishmash', '可疑的黑暗料理', 'food', 2),

  // Generic fallbacks
  {
    defId: 'book.custom',
    category: 'book',
    defaultName: '书籍',
    fixed: false,
    salienceTier: 1,
    traits: ['readable'],
    readable: { kind: 'book' },
    defaultTags: ['book', 'paper', 'non_cookable'],
  },
  {
    defId: 'food.custom',
    category: 'food',
    defaultName: '食物',
    fixed: false,
    salienceTier: 1,
    traits: ['consumable'],
    consumable: { kind: 'food', stackable: true },
    defaultTags: ['edible', 'food'],
  },
  {
    defId: 'ingredient.custom',
    category: 'ingredient',
    defaultName: '烹饪食材',
    fixed: false,
    salienceTier: 2,
    traits: ['consumable'],
    consumable: { kind: 'ingredient', stackable: true },
    defaultTags: ['edible', 'ingredient'],
  },
  {
    defId: 'water.custom',
    category: 'water',
    defaultName: '饮水',
    fixed: false,
    salienceTier: 1,
    traits: ['consumable'],
    consumable: { kind: 'water', stackable: true },
    defaultTags: ['water', 'liquid', 'potable'],
  },
  {
    defId: 'item.custom',
    category: 'item',
    defaultName: '物件',
    fixed: false,
    salienceTier: 3,
    traits: [],
    defaultTags: ['item'],
  },
  {
    defId: 'object.panel',
    category: 'panel',
    defaultName: '窗格',
    fixed: true,
    salienceTier: 4,
    traits: ['container'],
    container: { shape: 'panel', defaultCapacity: 0, opened: false, transparent: false, acceptTags: [] },
    defaultTags: ['panel', 'non_cookable'],
  },
  {
    defId: 'object.storage',
    category: 'storage',
    defaultName: '收纳柜',
    fixed: true,
    salienceTier: 1,
    traits: ['container'],
    container: { shape: 'storage', defaultCapacity: 4, opened: false, transparent: false, acceptTags: null },
    defaultTags: ['furniture', 'storage', 'non_cookable'],
  },
  {
    defId: 'object.vessel',
    category: 'vessel',
    defaultName: '盛水容器',
    fixed: false,
    salienceTier: 1,
    traits: ['vessel', 'consumable'],
    vessel: { defaultCapacity: 1 },
    consumable: { kind: 'water', stackable: true },
    defaultTags: ['vessel', 'water', 'liquid', 'potable'],
  },
  {
    defId: 'object.solid',
    category: 'solid',
    defaultName: '固体物件',
    fixed: false,
    salienceTier: 3,
    traits: [],
    defaultTags: ['solid', 'non_cookable'],
  },
  {
    defId: 'fixture.seat',
    category: 'fixture',
    defaultName: '座位设施',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'seat', defaultCapacity: 1, affordances: ['sit'] },
    defaultTags: ['furniture', 'seat', 'non_cookable'],
  },
  {
    defId: 'fixture.planter',
    category: 'fixture',
    defaultName: '植物盆栽',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture', 'growable'],
    fixture: { template: 'planter', defaultCapacity: 1, affordances: ['water'] },
    defaultTags: ['plant', 'planter', 'non_cookable'],
  },
  {
    defId: 'fixture.bed',
    category: 'fixture',
    defaultName: '床铺',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'bed', defaultCapacity: 1, affordances: ['lie_down', 'get_up'] },
    defaultTags: ['furniture', 'bed', 'non_cookable'],
  },
  {
    defId: 'fixture.lamp',
    category: 'fixture',
    defaultName: '灯具',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'lamp', defaultCapacity: 1, affordances: ['switch_on', 'switch_off'], defaultState: { lit: true } },
    defaultTags: ['furniture', 'lamp', 'non_cookable'],
  },
  {
    defId: 'fixture.desk',
    category: 'fixture',
    defaultName: '书桌/工作台',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'desk', defaultCapacity: 1, affordances: ['sit', 'stand'] },
    defaultTags: ['furniture', 'desk', 'non_cookable'],
  },
  {
    defId: 'fixture.cookware',
    category: 'fixture',
    defaultName: '厨具/茶具',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'cookware', defaultCapacity: 1, affordances: ['cook', 'discard'] },
    defaultTags: ['furniture', 'cookware', 'non_cookable'],
  },
  {
    defId: 'fixture.shelf',
    category: 'fixture',
    defaultName: '公共书架',
    fixed: true,
    salienceTier: 1,
    traits: ['container', 'fixture'],
    container: { shape: 'storage', defaultCapacity: 8, opened: true, alwaysOpen: true, transparent: false, acceptTags: ['book'] },
    fixture: { template: 'shelf', defaultCapacity: 8, affordances: ['leave_note'] },
    defaultTags: ['furniture', 'shelf', 'non_cookable'],
  },
  {
    defId: 'fixture.noteboard',
    category: 'fixture',
    defaultName: '公告留言板',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'noteboard', defaultCapacity: 16, affordances: ['post_note'] },
    defaultTags: ['furniture', 'noteboard', 'non_cookable'],
  },
];

function deepFreeze(v) {
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return FREEZE(v.map(deepFreeze));
  const out = {};
  for (const [k, val] of Object.entries(v)) out[k] = deepFreeze(val);
  return FREEZE(out);
}

const CATALOG = new Map(RAW_DEFS.map(d => [d.defId, deepFreeze(d)]));

export const SPAWN_POOL = Object.freeze([
  deepFreeze({
    defId: 'loot.pink_shell',
    name: '浅粉色扇贝壳',
    weight: 35,
    consumable: null,
  }),
  deepFreeze({
    defId: 'ingredient.seaweed',
    name: '海藻',
    weight: 25,
    consumable: { kind: 'ingredient', total: 1, portions: 1 },
  }),
  deepFreeze({
    defId: 'loot.drift_bottle',
    name: '漂流瓶',
    weight: 20,
    consumable: null,
  }),
  deepFreeze({
    defId: 'ingredient.dried_fish',
    name: '鱼干',
    weight: 20,
    consumable: { kind: 'ingredient', total: 1, portions: 1 },
  }),
]);

export function spawnPoolList() {
  return SPAWN_POOL;
}

const SEASIDE_ID_MAP = Object.freeze({
  casement: 'object.casement',
  cupboard: 'object.cupboard',
  jug: 'vessel.glass_jug',
  'cup-blue': 'vessel.cup_blue',
  'cup-white': 'vessel.cup_white',
  'terrace-bench': 'fixture.seat.terrace_bench',
  'attic-bed-1': 'fixture.bed.pine_single',
  'attic-bed-2': 'fixture.bed.pine_single',
  'attic-bed-3': 'fixture.bed.pine_single',
  'bedside-lamp': 'fixture.lamp.bedside',
  'study-desk': 'fixture.desk.study',
  'study-shelf': 'fixture.shelf.public',
  'kitchen-stove': 'fixture.cookware.stove',
  'tea-kettle': 'fixture.cookware.kettle',
  'square-board': 'fixture.noteboard.square',
  pool: 'book.tide_notes',
  wind: 'book.lighthouse_keeper',
  cookbook: 'book.seaside_cookbook',
  glass: 'water.cool_pitcher',
  water: 'water.bucket',
  bread: 'food.butter_bread',
  rice: 'food.crab_onigiri',
  apple: 'food.apple_basket',
  plant: 'herb.mint_plant',
  shell: 'loot.pink_shell',
});

const TEMPLATE_MAP = Object.freeze({
  panel: 'object.panel',
  storage: 'object.storage',
  vessel: 'object.vessel',
  seat: 'fixture.seat',
  planter: 'fixture.planter',
  bed: 'fixture.bed',
  lamp: 'fixture.lamp',
  desk: 'fixture.desk',
  cookware: 'fixture.cookware',
  shelf: 'fixture.shelf',
  noteboard: 'fixture.noteboard',
});

const SHAPE_MAP = Object.freeze({
  panel: 'object.panel',
  storage: 'object.storage',
  vessel: 'object.vessel',
  solid: 'object.solid',
});

const KIND_MAP = Object.freeze({
  book: 'book.custom',
  food: 'food.custom',
  water: 'water.custom',
  ingredient: 'ingredient.custom',
  item: 'item.custom',
});

export const CULINARY_TAG_GROUPS = Object.freeze({
  fruit: Object.freeze(['edible', 'fruit', 'culinary_fruit']),
  seafood: Object.freeze(['edible', 'seafood']),
  herb: Object.freeze(['edible', 'herb', 'aromatic']),
  grain: Object.freeze(['edible', 'grain']),
  bread: Object.freeze(['edible', 'grain', 'bread', 'baked']),
  rice: Object.freeze(['edible', 'grain', 'rice', 'staple']),
  vegetable: Object.freeze(['edible', 'vegetable']),
  fish: Object.freeze(['edible', 'seafood', 'fish']),
  seaweed: Object.freeze(['edible', 'seafood', 'seaweed', 'vegetable']),
  sweet: Object.freeze(['sweet']),
  savory: Object.freeze(['savory']),
});

export function expandCulinaryTags(rawTags) {
  if (!Array.isArray(rawTags) || Object.getPrototypeOf(rawTags) !== Array.prototype ||
      Reflect.ownKeys(rawTags).length !== rawTags.length + 1 || rawTags.length < 1 || rawTags.length > 8) {
    throw Error('INVALID_ARGUMENT');
  }
  const out = ['edible'];
  for (const tag of rawTags) {
    if (typeof tag !== 'string' || !Object.hasOwn(CULINARY_TAG_GROUPS, tag)) {
      throw Error('INVALID_ARGUMENT');
    }
    for (const expanded of CULINARY_TAG_GROUPS[tag]) {
      if (!out.includes(expanded)) out.push(expanded);
    }
  }
  return out;
}

export function hasDef(defId) {
  return typeof defId === 'string' && CATALOG.has(defId);
}

export function getDef(defId) {
  return typeof defId === 'string' ? CATALOG.get(defId) ?? null : null;
}

export function salienceTierOf(defId) {
  return getDef(defId)?.salienceTier ?? 3;
}

export function resolveDefId(input) {
  if (!input) return 'item.custom';
  if (typeof input === 'string') {
    if (CATALOG.has(input)) return input;
    return SEASIDE_ID_MAP[input] ?? TEMPLATE_MAP[input] ?? SHAPE_MAP[input] ?? KIND_MAP[input] ?? 'item.custom';
  }
  if (typeof input === 'object') {
    if (typeof input.defId === 'string' && CATALOG.has(input.defId)) return input.defId;
    if (typeof input.id === 'string' && SEASIDE_ID_MAP[input.id]) return SEASIDE_ID_MAP[input.id];
    if (typeof input.template === 'string' && TEMPLATE_MAP[input.template]) return TEMPLATE_MAP[input.template];
    if (typeof input.shape === 'string' && SHAPE_MAP[input.shape]) return SHAPE_MAP[input.shape];
    if (typeof input.kind === 'string' && KIND_MAP[input.kind]) return KIND_MAP[input.kind];
  }
  return 'item.custom';
}

export function isValidFixtureTemplate(template) {
  return typeof template === 'string' && VALID_TEMPLATES.has(template);
}

export function isValidConsumableKind(kind) {
  return typeof kind === 'string' && VALID_CONSUMABLE_KINDS.has(kind);
}

export function defaultTagsFor(defId) {
  const def = getDef(defId);
  return def ? [...def.defaultTags] : ['item'];
}

export function fixtureTemplatesList() {
  return FIXTURE_TEMPLATES;
}

export function catalogList() {
  return [...CATALOG.values()];
}
