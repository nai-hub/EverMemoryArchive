// Pure deterministic five-slot cooking synthesis engine (113 lifestyle recipes + tea/milk-tea/coffee/soups + emaSeaside).
// Zero LLM calls, zero prompt spoilers (P03/P08).

import { createCatalogRegistry, defaultTagsFor, getDef } from './item-catalog.mjs';

export const SEASIDE_COOKBOOK_PAGES = Object.freeze([
  '【海边小厨杂记】炒锅（海盐小灶台）擅长煎、炒、烤与面点烘焙；水锅（陶土茶壶）需加清水或鲜牛奶，用来煮茶、煮咖啡、熬粥与煲汤。相同食材放多份只会融成一锅且多消耗材料，切记别把贝壳或书本丢进锅里，也别把甜水果与生肉海鲜硬炖在一起。',
  '【热薄荷茶】用陶土茶壶煮制：取露台采收的新鲜薄荷叶与清水一同入壶，慢煮出清冽香气。海风微凉或下雨天喝上一杯，整个人都会暖和舒畅起来。',
  '【海鲜烤饭团】用海盐小灶台烹制：将蟹肉饭团与鱼干或海藻同烤，直到米粒表面微焦金黄，海味的鲜香会渗进饭团里。',
  '【香甜烤苹果】用海盐小灶台烹制：直接放入苹果烘烤至软糯多汁，就会溢出焦糖般的甜香。若想自己试试手气，也可以把水果、面包或手边食材放进灶台或茶壶搭配。',
  '【早餐 · 蜂蜜热牛奶】用水锅煮制：鲜牛奶配上一勺槐花蜂蜜温火慢煮，不用加清水也能煮得顺滑香甜，早上喝上一杯最暖胃。',
  '【早餐 · 金黄煎蛋卷】用炒锅烹制：打入农家鲜蛋直接小火慢煎，就能端出松软的金黄煎蛋卷；想更丰盛些，配时令青菜也很好。',
  '【早餐 · 番茄炒蛋】用炒锅烹制：熟番茄与农家鲜蛋同炒（加少许海盐更提味），酸甜鲜香又下饭，是晨间桌上的常备家常菜。',
  '【午餐 · 海鲜蛋炒饭】用炒锅烹制：珍珠大米配农家鲜蛋，再加海捕鲜虾或海蟹肉大火快炒，米粒金黄分明，鲜香扑鼻。',
  '【午餐 · 香煎海鲈鱼】用炒锅烹制：鲜海鲈鱼抹一点淡味黄油或淋黄柠檬汁入锅香煎，鱼皮焦脆、鱼肉嫩滑多汁。',
  '【晚餐 · 奶油南瓜浓汤】用水锅或炒锅皆可：贝贝南瓜配鲜牛奶与少许海盐慢煮成绵密浓汤，暖黄顺滑，夜晚喝起来格外舒心。',
  '【晚餐 · 菌菇嫩鸡汤】用水锅煮制：清水加入嫩鸡腿肉与白玉鲜菇慢煲，菌鲜与鸡汤融在一起，清润不腻。',
  '【晚餐 · 蒜香时蔬小炒】用炒锅烹制：时令青菜配少许暖香辛料快速翻炒，碧绿脆嫩，带着家常锅气。',
  '【宵夜 · 暖胃海鲜粥】用水锅煮制：清水下入珍珠大米与海捕鲜虾（或海藻）细火慢熬，夜里来一碗温和又顶饱。',
  '【午后茶饮 · 醇香红茶】用水锅煮制：清水煮沸后投祁门红茶，汤色红亮醇厚；若喜欢果酸风味，也可切一片黄柠檬同煮。',
  '【提神热饮 · 现煮黑咖啡】用水锅煮制：清水搭配烘焙咖啡豆慢煮出微苦醇香的热黑咖，适合清晨或夜深提神。',
]);

const ALIAS_MATERIALS = Object.freeze([
  { id: 'water_bucket', aliases: ['饮水桶', '补给饮用水', '一壶凉水', '玻璃水壶', '蓝杯', '白杯', '饮水'], tags: ['water', 'liquid', 'potable'] },
  { id: 'ingredient.mint', aliases: ['新鲜薄荷叶', '薄荷叶', '鲜薄荷叶'], tags: ['edible', 'herb', 'mint', 'aromatic'] },
  { id: 'ingredient.jasmine_tea', aliases: ['茉莉花茶'], tags: ['edible', 'tea', 'jasmine_tea', 'flower', 'herb', 'floral', 'aromatic', 'sweet'] },
  { id: 'ingredient.green_tea', aliases: ['碧螺绿茶', '绿茶'], tags: ['edible', 'tea', 'green_tea', 'herb', 'aromatic'] },
  { id: 'ingredient.black_tea', aliases: ['祁门红茶', '红茶'], tags: ['edible', 'tea', 'black_tea', 'herb', 'aromatic'] },
  { id: 'ingredient.chamomile', aliases: ['洋甘菊花', '洋甘菊'], tags: ['edible', 'flower', 'herb', 'chamomile', 'floral', 'aromatic'] },
  { id: 'ingredient.coffee_bean', aliases: ['烘焙咖啡豆', '咖啡豆'], tags: ['edible', 'coffee', 'coffee_bean', 'aromatic'] },
  { id: 'ingredient.apple', aliases: ['一筐苹果', '苹果', '红富士苹果'], tags: ['edible', 'fruit', 'culinary_fruit', 'apple', 'sweet'] },
  { id: 'crab_riceball', aliases: ['蟹肉饭团', '补给饭团', '饭团'], tags: ['edible', 'grain', 'rice', 'staple', 'savory'] },
  { id: 'cream_bread', aliases: ['奶油面包', '面包'], tags: ['edible', 'grain', 'bread', 'baked', 'sweet'] },
  { id: 'ingredient.dried_fish', aliases: ['鱼干', '海鱼', '海鲜'], tags: ['edible', 'seafood', 'fish', 'savory'] },
  { id: 'ingredient.seaweed', aliases: ['海藻', '海带', '干海带'], tags: ['edible', 'seafood', 'seaweed', 'vegetable', 'savory'] },
  { id: 'seashell', aliases: ['浅粉色扇贝壳', '贝壳'], tags: ['hard_inedible', 'shell'] },
]);

const RECOGNIZABLE_TAG = new Set(['water', 'edible', 'hard_inedible']);
const GENERIC_CUSTOM_DEFS = new Set(['food.custom', 'ingredient.custom', 'water.custom', 'item.custom', 'object.solid']);

const BOTW_ID_COND = Object.freeze({
  'botw:apple': { tag: 'apple' },
  'botw:wildberry': { tag: 'wildberry' },
  'botw:hydromelon': { tag: 'melon' },
  'botw:voltfruit': { anyOf: [{ tag: 'lemon' }, { tag: 'strawberry' }, { tag: 'voltfruit' }] },
  'botw:mighty_bananas': { tag: 'banana' },
  'botw:fortified_pumpkin': { tag: 'pumpkin' },
  'botw:spicy_pepper': { tag: 'pepper' },
  'botw:tabantha_wheat': { tag: 'wheat' },
  'botw:cane_sugar': { tag: 'sugar' },
  'botw:hylian_rice': { tag: 'rice' },
  'botw:goat_butter': { tag: 'butter' },
  'botw:rock_salt': { tag: 'salt' },
  'botw:fresh_milk': { tag: 'milk' },
  'botw:bird_egg': { tag: 'egg' },
  'botw:courser_bee_honey': { tag: 'honey' },
  'botw:goron_spice': { tag: 'spice' },
  'botw:hearty_salmon': { tag: 'salmon' },
  'botw:hearty_blueshell_snail': { tag: 'snail' },
  'botw:raw_gourmet_meat': { tag: 'gourmet_meat' },
  'botw:raw_whole_bird': { tag: 'whole_bird' },
  'botw:raw_prime_meat': { tag: 'prime_meat' },
  'botw:raw_bird_thigh': { tag: 'bird_thigh' },
  'botw:raw_meat': { tag: 'raw_meat' },
  'botw:raw_bird_drumstick': { tag: 'bird_drumstick' },
});

const sId = id => BOTW_ID_COND[id] ?? { tag: id.replace(/^botw:/, '') };
const sTag = tag => ({ tag });
const sAny = (...anyOf) => ({ anyOf });
const sOpt = cond => ({ ...cond, optional: true });
const sAnyOpt = { anyOf: [], optional: true };

const VEG_HERB_FLOWER = sAny(sTag('vegetable'), sTag('herb'), sTag('flower'));
const ALL_MEAT_SLOT = sAny(
  sId('botw:raw_gourmet_meat'), sId('botw:raw_whole_bird'),
  sId('botw:raw_prime_meat'), sId('botw:raw_bird_thigh'),
  sId('botw:raw_meat'), sId('botw:raw_bird_drumstick')
);

const botwRecipe = ({
  priority,
  id,
  defId,
  name,
  slots,
  strictNoExtraUnique = false,
  appliances = ['kitchen-stove'],
  affordances = ['cook'],
  kind = 'food',
  portions = slots.filter(s => !s.optional).length >= 3 ? 2 : 1,
  recovery,
  temperatureDelta,
  flavor,
  sensation,
  feedback,
}) => {
  const reqCount = slots.filter(s => !s.optional).length;
  const defaultRecovery = reqCount >= 5 ? 1600 : reqCount === 4 ? 1540 : reqCount === 3 ? 1480 : reqCount === 2 ? 1380 : 1260;
  const defaultTemp = reqCount >= 4 ? 200 : reqCount >= 2 ? 160 : 120;
  return {
    priority,
    tier: 'signature',
    id,
    defId,
    name,
    appliances,
    affordances,
    formula: {
      rule: 'unique_slots',
      slots,
      strictNoExtraUnique,
      minInputs: 1,
      maxInputs: 5,
    },
    output: {
      kind,
      portions,
      recovery: recovery ?? defaultRecovery,
      temperatureDelta: temperatureDelta ?? defaultTemp,
      quality: 'fine',
      flavor: JSON.stringify(flavor),
      sensation,
      feedback,
    },
  };
};

const drinkRecipe = ({
  priority,
  id,
  defId,
  name,
  slots,
  strictNoExtraUnique = true,
  kind = 'water',
  portions = 2,
  recovery = 1400,
  temperatureDelta = 220,
  flavor,
  sensation,
  feedback,
}) => ({
  priority,
  tier: 'signature',
  id,
  defId,
  name,
  appliances: ['tea-kettle'],
  affordances: ['brew'],
  formula: {
    rule: 'unique_slots',
    slots,
    strictNoExtraUnique,
    minInputs: 1,
    maxInputs: 5,
  },
  output: {
    kind,
    portions,
    recovery,
    temperatureDelta,
    quality: 'fine',
    flavor: JSON.stringify(flavor),
    sensation,
    feedback,
  },
});

const RECIPES = Object.freeze([
  // --- Layer 1: Hard dubious rejections ---
  {
    priority: 10,
    tier: 'dubious',
    id: 'dubious_rock_hard',
    defId: 'dish.dubious_rock_hard',
    name: '硬邦邦的奇怪锅物',
    appliances: ['kitchen-stove', 'tea-kettle'],
    affordances: ['cook', 'brew'],
    formula: { rule: 'any_tag', requireTags: ['hard_inedible'], minInputs: 1, maxInputs: 5 },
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
    priority: 15,
    tier: 'dubious',
    id: 'dubious_kettle_clash',
    defId: 'dish.dubious_kettle_clash',
    name: '奇怪的浑浊热汤',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: { rule: 'sweet_fruit_protein_clash', minInputs: 2, maxInputs: 5 },
    output: {
      kind: 'water',
      portions: 1,
      recovery: 150,
      temperatureDelta: 0,
      quality: 'dubious',
      flavor: JSON.stringify(['fishy', 'murky', 'clashing']),
      sensation: '甜腻果浆混着生腥气味浮在浑浊热汤里，难以下咽。',
      feedback: '水锅里把甜水果和生肉海鲜炖在一起，冒出一股甜腥怪味，煮成了奇怪的浑浊热汤。',
    },
  },
  {
    priority: 18,
    tier: 'dubious',
    id: 'dubious_stove_clash',
    defId: 'dish.dubious_mishmash',
    name: '可疑的黑暗料理',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: { rule: 'sweet_fruit_savory_clash', minInputs: 2, maxInputs: 5 },
    output: {
      kind: 'food',
      portions: 1,
      recovery: 150,
      temperatureDelta: 0,
      quality: 'dubious',
      flavor: JSON.stringify(['scorched', 'muddy', 'clashing']),
      sensation: '甜腻焦糖混着生腥咸味糊成一团，口感古怪发苦。',
      feedback: '锅里糊成一团说不清颜色的东西，甜味和咸腥混作一气，做出了可疑的黑暗料理。',
    },
  },

  // --- Layer 2A: Kettle Tea / Flavored Tea / Milk Tea / Coffee / Hot Milk ---
  drinkRecipe({
    priority: 29,
    id: 'mocha_latte',
    defId: 'dish.mocha_latte',
    name: '摩卡拿铁',
    slots: [sTag('milk'), sTag('coffee_bean'), sTag('cocoa'), sOpt(sTag('water')), sOpt(sTag('sugar')), sOpt(sTag('cream'))],
    recovery: 1500,
    temperatureDelta: 220,
    flavor: ['coffee', 'chocolate', 'creamy'],
    sensation: '可可的香浓甜润融进现煮咖啡与热鲜奶，顺滑醇厚。',
    feedback: '咖啡醇香、可可粉与鲜奶在壶里慢慢交融，煮出一杯香浓的摩卡拿铁。',
  }),
  drinkRecipe({
    priority: 30,
    id: 'honey_latte',
    defId: 'dish.honey_latte',
    name: '蜂蜜拿铁',
    slots: [sTag('milk'), sTag('coffee_bean'), sTag('honey'), sOpt(sTag('water')), sOpt(sTag('sugar'))],
    recovery: 1480,
    temperatureDelta: 220,
    flavor: ['coffee', 'milky', 'honey_sweet'],
    sensation: '绵密热奶裹着烘焙咖啡与温润花蜜，回甘柔和醒神。',
    feedback: '奶香、咖啡醇香与槐花蜜融在一起，煮出了一杯温润的蜂蜜拿铁。',
  }),
  drinkRecipe({
    priority: 31,
    id: 'milk_latte',
    defId: 'dish.milk_latte',
    name: '鲜奶拿铁',
    slots: [sTag('milk'), sTag('coffee_bean'), sOpt(sTag('water')), sOpt(sTag('sugar'))],
    recovery: 1440,
    temperatureDelta: 220,
    flavor: ['coffee', 'creamy', 'toasted'],
    sensation: '鲜奶柔和了咖啡豆的微苦，口感醇厚顺滑。',
    feedback: '浓郁咖啡液融进温热鲜奶里，煮出了一杯香醇的鲜奶拿铁。',
  }),
  drinkRecipe({
    priority: 31.5,
    id: 'hot_cocoa',
    defId: 'dish.hot_cocoa',
    name: '热可可',
    slots: [sTag('cocoa'), sAny(sTag('milk'), sTag('water')), sOpt(sTag('water')), sOpt(sTag('sugar')), sOpt(sTag('honey')), sOpt(sTag('cream')), sOpt(sTag('cinnamon'))],
    recovery: 1450,
    temperatureDelta: 230,
    flavor: ['chocolate', 'creamy', 'warm_sweet'],
    sensation: '浓郁丝滑的可可热饮带着温柔甜香，喝一口整个人都暖起来。',
    feedback: '可可粉在温热奶汤里化得细腻丝滑，煮出了一杯香甜暖身的热可可。',
  }),
  drinkRecipe({
    priority: 32,
    id: 'black_coffee',
    defId: 'dish.black_coffee',
    name: '现煮黑咖啡',
    slots: [sTag('water'), sTag('coffee_bean'), sOpt(sTag('sugar')), sOpt(sTag('honey'))],
    recovery: 1360,
    temperatureDelta: 220,
    flavor: ['coffee', 'bitter', 'roasted'],
    sensation: '干爽利落的焦苦醇香迅速漫开，提神醒脑。',
    feedback: '热水萃出烘焙咖啡豆的焦糖苦香，煮出了一壶现煮黑咖啡。',
  }),
  drinkRecipe({
    priority: 33,
    id: 'black_milk_tea',
    defId: 'dish.black_milk_tea',
    name: '红茶鲜奶茶',
    slots: [sTag('milk'), sTag('black_tea'), sOpt(sTag('water')), sOpt(sTag('sugar')), sOpt(sTag('honey'))],
    recovery: 1460,
    temperatureDelta: 220,
    flavor: ['tea', 'milky', 'warm_sweet'],
    sensation: '红茶的厚润茶韵与鲜奶完美融合，温暖顺滑。',
    feedback: '茶汤慢慢染暖了鲜牛奶，煮出了一壶丝滑香甜的红茶鲜奶茶。',
  }),
  drinkRecipe({
    priority: 33.2,
    id: 'matcha_latte',
    defId: 'dish.matcha_latte',
    name: '宇治抹茶拿铁',
    slots: [sTag('milk'), sTag('matcha'), sOpt(sTag('water')), sOpt(sTag('sugar')), sOpt(sTag('honey')), sOpt(sTag('cream'))],
    recovery: 1460,
    temperatureDelta: 220,
    flavor: ['matcha', 'milky', 'mild_bitter'],
    sensation: '绵密热奶裹着鲜浓抹茶清苦与微甜回甘，茶韵细腻。',
    feedback: '宇治抹茶在热鲜奶里拂出翠绿奶沫，煮出了一杯温润的宇治抹茶拿铁。',
  }),
  drinkRecipe({
    priority: 33.6,
    id: 'oolong_milk_tea',
    defId: 'dish.oolong_milk_tea',
    name: '乌龙鲜奶茶',
    slots: [sTag('milk'), sTag('oolong_tea'), sOpt(sTag('water')), sOpt(sTag('sugar')), sOpt(sTag('honey')), sOpt(sTag('cream'))],
    recovery: 1460,
    temperatureDelta: 220,
    flavor: ['tea', 'roasted', 'milky'],
    sensation: '焙火乌龙的醇厚茶韵融进丝滑鲜奶，余韵清甜不腻。',
    feedback: '冻顶乌龙与鲜牛奶慢煮相融，沏出了一壶醇香顺口的乌龙鲜奶茶。',
  }),
  drinkRecipe({
    priority: 34,
    id: 'jasmine_milk_tea',
    defId: 'dish.jasmine_milk_tea',
    name: '茉莉奶绿',
    slots: [sTag('milk'), sAny(sTag('jasmine_tea'), sTag('green_tea')), sOpt(sTag('water')), sOpt(sTag('sugar')), sOpt(sTag('honey'))],
    recovery: 1450,
    temperatureDelta: 220,
    flavor: ['floral', 'tea', 'creamy'],
    sensation: '清雅茉莉与茶香穿过奶香浮上来，丝滑却毫不腻口。',
    feedback: '奶香里透出清冽的茉莉绿茶韵味，煮好了清甜顺滑的茉莉奶绿。',
  }),
  drinkRecipe({
    priority: 35,
    id: 'honey_warm_milk',
    defId: 'dish.honey_warm_milk',
    name: '蜂蜜热牛奶',
    slots: [sTag('milk'), sTag('honey'), sOpt(sTag('water')), sOpt(sTag('sugar'))],
    recovery: 1420,
    temperatureDelta: 200,
    flavor: ['milky', 'honey_sweet', 'gentle'],
    sensation: '温甜顺滑的热奶带着淡淡花蜜香，喝完浑身放松。',
    feedback: '槐花蜜在温热鲜奶里化开，煮出了一杯柔顺暖胃的蜂蜜热牛奶。',
  }),
  drinkRecipe({
    priority: 36,
    id: 'lemon_black_tea',
    defId: 'dish.lemon_black_tea',
    name: '柠檬红茶',
    slots: [sTag('water'), sTag('black_tea'), sTag('lemon'), sOpt(sTag('honey')), sOpt(sTag('sugar'))],
    recovery: 1400,
    temperatureDelta: 210,
    flavor: ['tea', 'citrus', 'tart_sweet'],
    sensation: '红茶醇香中透出清亮柠檬果酸，生津解腻。',
    feedback: '柠檬汁冲开了祁门红茶的厚实茶气，泡出了一壶清爽的柠檬红茶。',
  }),
  drinkRecipe({
    priority: 37,
    id: 'lemon_green_tea',
    defId: 'dish.lemon_green_tea',
    name: '柠檬绿茶',
    slots: [sTag('water'), sTag('green_tea'), sTag('lemon'), sOpt(sTag('honey')), sOpt(sTag('sugar'))],
    recovery: 1380,
    temperatureDelta: 210,
    flavor: ['tea', 'citrus', 'crisp'],
    sensation: '碧螺绿茶的鲜爽遇上黄柠檬清酸，一口透亮醒神。',
    feedback: '绿茶汤里漾着鲜明柠檬清气，泡好了一壶爽口的柠檬绿茶。',
  }),
  drinkRecipe({
    priority: 36.3,
    id: 'peach_oolong_tea',
    defId: 'dish.peach_oolong_tea',
    name: '蜜桃乌龙茶',
    slots: [sTag('water'), sTag('oolong_tea'), sTag('peach'), sOpt(sTag('honey')), sOpt(sTag('sugar'))],
    recovery: 1420,
    temperatureDelta: 210,
    flavor: ['fruity', 'tea', 'floral'],
    sensation: '清甜水蜜桃果香融进乌龙茶汤，入口清鲜柔滑。',
    feedback: '水蜜桃果甜浸透焙香乌龙茶汤，煮出了一壶香甜清爽的蜜桃乌龙茶。',
  }),
  drinkRecipe({
    priority: 36.6,
    id: 'orange_black_tea',
    defId: 'dish.orange_black_tea',
    name: '橙香热红茶',
    slots: [sTag('water'), sTag('black_tea'), sTag('orange'), sOpt(sTag('honey')), sOpt(sTag('sugar')), sOpt(sTag('cinnamon'))],
    recovery: 1420,
    temperatureDelta: 220,
    flavor: ['citrus', 'tea', 'warm_sweet'],
    sensation: '明亮甜橙果香托着温厚红茶，酸甜暖心。',
    feedback: '甜橙果肉在红茶热汤里释放出柑橘清香，煮好了一壶橙香热红茶。',
  }),
  drinkRecipe({
    priority: 37.5,
    id: 'osmanthus_black_tea',
    defId: 'dish.osmanthus_black_tea',
    name: '桂花红茶',
    slots: [sTag('water'), sTag('black_tea'), sTag('osmanthus'), sOpt(sTag('honey')), sOpt(sTag('sugar'))],
    recovery: 1410,
    temperatureDelta: 220,
    flavor: ['floral', 'tea', 'honey_sweet'],
    sensation: '金黄干桂花浮在红亮茶汤里，甜润幽香格外治愈。',
    feedback: '桂花清甜融进祁门红茶，泡出了一壶秋意满满的桂花红茶。',
  }),
  drinkRecipe({
    priority: 38,
    id: 'honey_black_tea',
    defId: 'dish.honey_black_tea',
    name: '蜂蜜红茶',
    slots: [sTag('water'), sTag('black_tea'), sTag('honey'), sOpt(sTag('sugar'))],
    recovery: 1400,
    temperatureDelta: 220,
    flavor: ['tea', 'honey_sweet', 'mellow'],
    sensation: '红茶暖香包裹着花蜜甘甜，顺喉无涩感。',
    feedback: '蜂蜜柔化了红茶汤色，煮出了一壶甘润暖身的蜂蜜红茶。',
  }),
  drinkRecipe({
    priority: 39.5,
    id: 'brown_sugar_ginger_tea',
    defId: 'dish.brown_sugar_ginger_tea',
    name: '红糖姜茶',
    slots: [sTag('water'), sTag('ginger'), sTag('brown_sugar'), sOpt(sTag('honey')), sOpt(sTag('cinnamon'))],
    recovery: 1460,
    temperatureDelta: 260,
    flavor: ['spicy', 'caramelized', 'warm'],
    sensation: '辛辣暖胃的鲜生姜融在焦香红糖里，喝下去从胃里暖到指尖。',
    feedback: '姜片与红糖在热水中细火煮透，熬出了一壶驱寒暖身的红糖姜茶。',
  }),
  drinkRecipe({
    priority: 40,
    id: 'hot_mint_tea',
    defId: 'dish.hot_mint_tea',
    name: '热薄荷茶',
    slots: [sTag('mint'), sTag('water')],
    strictNoExtraUnique: true,
    recovery: 1500,
    temperatureDelta: 240,
    flavor: ['cool_mint', 'herbal', 'mild_bitter'],
    sensation: '温热清冽的茶汤带着微辛的薄荷凉意，入喉清爽。',
    feedback: '清冽的薄荷香气随热气散开，煮出了一壶热薄荷茶。',
  }),
  drinkRecipe({
    priority: 41,
    id: 'hot_green_tea',
    defId: 'dish.hot_green_tea',
    name: '热绿茶',
    slots: [sTag('water'), sTag('green_tea'), sOpt(sTag('sugar'))],
    recovery: 1360,
    temperatureDelta: 210,
    flavor: ['tea', 'fresh_green', 'clean'],
    sensation: '嫩芽茶汤清鲜微苦，咽下后舌根缓缓回甘。',
    feedback: '茶叶在热水中舒展沉浮，沏出了一壶清鲜碧润的热绿茶。',
  }),
  drinkRecipe({
    priority: 42,
    id: 'hot_black_tea',
    defId: 'dish.hot_black_tea',
    name: '醇香红茶',
    slots: [sTag('water'), sTag('black_tea'), sOpt(sTag('sugar'))],
    recovery: 1380,
    temperatureDelta: 220,
    flavor: ['tea', 'roasted', 'mellow'],
    sensation: '红亮茶汤带着温和麦芽与焦糖般的暖香，顺口厚实。',
    feedback: '琥珀红亮的茶汤飘出醇厚茶香，煮好了一壶醇香红茶。',
  }),
  drinkRecipe({
    priority: 43,
    id: 'hot_jasmine_tea',
    defId: 'dish.hot_jasmine_tea',
    name: '茉莉花茶',
    slots: [sTag('water'), sTag('jasmine_tea'), sOpt(sTag('honey')), sOpt(sTag('sugar'))],
    recovery: 1390,
    temperatureDelta: 220,
    flavor: ['floral', 'tea', 'fragrant'],
    sensation: '清雅茉莉花香先于茶味扑鼻而来，饮后满口余芬。',
    feedback: '细密热气托着清幽茉莉花香散开，煮出了一壶温润的茉莉花茶。',
  }),
  drinkRecipe({
    priority: 44,
    id: 'hot_chamomile_tea',
    defId: 'dish.hot_chamomile_tea',
    name: '洋甘菊花茶',
    slots: [sTag('water'), sTag('chamomile'), sOpt(sTag('honey')), sOpt(sTag('sugar'))],
    recovery: 1380,
    temperatureDelta: 220,
    flavor: ['floral', 'herbal', 'mild_sweet'],
    sensation: '带着淡淡青苹果般柔甜的花草热汤，令人安神舒缓。',
    feedback: '金色洋甘菊在热水中绽开，泡出了一壶柔和安神的洋甘菊花茶。',
  }),
  drinkRecipe({
    priority: 42.5,
    id: 'hot_oolong_tea',
    defId: 'dish.hot_oolong_tea',
    name: '醇香乌龙茶',
    slots: [sTag('water'), sTag('oolong_tea'), sOpt(sTag('sugar')), sOpt(sTag('honey'))],
    recovery: 1380,
    temperatureDelta: 220,
    flavor: ['tea', 'roasted', 'clean'],
    sensation: '金黄透亮的乌龙茶汤自带焙火香气，回甘清雅。',
    feedback: '冻顶乌龙在沸水中缓缓舒展，沏出了一壶回味悠长的醇香乌龙茶。',
  }),
  drinkRecipe({
    priority: 44.2,
    id: 'rose_tea',
    defId: 'dish.rose_tea',
    name: '玫瑰花茶',
    slots: [sTag('water'), sTag('rose'), sOpt(sTag('honey')), sOpt(sTag('sugar'))],
    recovery: 1390,
    temperatureDelta: 210,
    flavor: ['floral', 'aromatic', 'gentle'],
    sensation: '柔和的玫瑰幽香随热气萦绕，茶汤温顺清甜。',
    feedback: '干玫瑰花瓣在热水里渐渐舒展，泡出了一壶幽香温柔的玫瑰花茶。',
  }),
  drinkRecipe({
    priority: 44.5,
    id: 'stewed_pear',
    defId: 'dish.stewed_pear',
    name: '冰糖炖雪梨',
    slots: [sTag('water'), sTag('pear'), sAny(sTag('sugar'), sTag('honey')), sOpt(sTag('osmanthus'))],
    recovery: 1450,
    temperatureDelta: 210,
    flavor: ['sweet', 'fruity', 'soothing'],
    sensation: '秋月梨炖得晶莹软糯，甜汤清润顺喉。',
    feedback: '雪梨块配糖水小火慢炖至软润透亮，煮好了一碗清甜润喉的冰糖炖雪梨。',
  }),

  // --- Layer 2B: Seaside Signature Stovetop Classics ---
  {
    priority: 50,
    tier: 'signature',
    id: 'seafood_grilled_riceball',
    defId: 'dish.seafood_grilled_riceball',
    name: '海鲜烤饭团',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'unique_slots',
      slots: [
        sAny(sTag('staple'), sTag('rice')),
        sAny(sTag('seaweed'), { defId: 'ingredient.dried_fish' }, sTag('seafood')),
      ],
      strictNoExtraUnique: true,
      matchGuard: uniqueMats =>
        uniqueMats.every(m => m.tags.includes('rice') || m.tags.includes('seafood')) &&
        (uniqueMats.some(m => m.defId === 'food.crab_onigiri' || m.defId === 'ingredient.dried_fish' || m.tags.includes('seaweed'))),
      minInputs: 2,
      maxInputs: 5,
    },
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
    priority: 55,
    tier: 'signature',
    id: 'baked_apple',
    defId: 'dish.baked_apple',
    name: '香甜烤苹果',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: { rule: 'exact_tags', allOf: ['apple'], allowExtraUnique: false, minInputs: 1, maxInputs: 5 },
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

  // --- Layer 3: Full 113 BotW Lifestyle Recipes (preserving all 4-5 slot luxury dishes!) ---
  botwRecipe({
    priority: 101, id: 'botw_recipe_1_fruitcake', defId: 'dish.fruitcake', name: '水果蛋糕',
    slots: [sAny(sId('botw:apple'), sId('botw:wildberry')), sTag('culinary_fruit'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar')],
    flavor: ['sweet', 'fruity', 'baked'], sensation: '湿润松软的蛋糕体裹着双层果香与糖霜甜意。', feedback: '麦香与多种果甜融进松软糕体，烤出了一整份精致的水果蛋糕。',
  }),
  botwRecipe({
    priority: 102, id: 'botw_recipe_2_seafood_paella', defId: 'dish.seafood_paella', name: '海鲜西班牙烩饭',
    slots: [sTag('porgy'), sId('botw:hearty_blueshell_snail'), sId('botw:hylian_rice'), sId('botw:goat_butter'), sId('botw:rock_salt')],
    flavor: ['umami', 'rich', 'briny'], sensation: '黄油米饭吸饱海鲷与海螺鲜汁，每一粒都咸鲜饱满。', feedback: '海鲷鱼、海螺与黄油米饭在锅里焖得金黄鲜亮，盛出豪华的海鲜西班牙烩饭。',
  }),
  botwRecipe({
    priority: 108, id: 'botw_recipe_8_creamy_heart_soup', defId: 'dish.creamy_heart_soup', name: '奶油暖心浓汤',
    slots: [sTag('radish'), sId('botw:hydromelon'), sId('botw:voltfruit'), sId('botw:fresh_milk')],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'refreshing_sweet', 'velvety'], sensation: '奶香清甜交织着白萝卜的温润甘甜，喝完从心口暖起来。', feedback: '鲜奶融化了瓜果与白萝卜的清甜，熬出一锅格外温柔的奶油暖心浓汤。',
  }),
  botwRecipe({
    priority: 109, id: 'botw_recipe_9_clam_chowder', defId: 'dish.clam_chowder', name: '奶油蛤蜊浓汤',
    slots: [sId('botw:fresh_milk'), sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sId('botw:hearty_blueshell_snail')],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'umami', 'buttery'], sensation: '绵密浓稠的白酱汤底衬着脆弹海螺贝肉，海味鲜浓。', feedback: '黄油面糊与鲜奶化开，把海螺贝肉熬成了醇厚诱人的奶油蛤蜊浓汤。',
  }),
  botwRecipe({
    priority: 110, id: 'botw_recipe_10_pumpkin_stew', defId: 'dish.pumpkin_stew', name: '奶油南瓜炖菜',
    slots: [sId('botw:fresh_milk'), sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sId('botw:fortified_pumpkin')],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'sweet_savory', 'velvety'], sensation: '粉糯南瓜在奶香黄油面糊里化得格外绵密。', feedback: '贝贝南瓜在鲜奶和黄油中慢炖至浓稠，端出一锅香甜醇厚的奶油南瓜炖菜。',
  }),
  botwRecipe({
    priority: 111, id: 'botw_recipe_11_gourmet_meat_stew', defId: 'dish.gourmet_meat_stew', name: '特级奶油炖肉',
    slots: [sId('botw:fresh_milk'), sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sAny(sId('botw:raw_gourmet_meat'), sId('botw:raw_whole_bird'))],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['rich', 'creamy', 'meaty'], sensation: '特级肉汁与黄油奶油白酱厚重缠绵，入口即化。', feedback: '特级肉块在浓白奶酱中慢炖到软烂入味，做成了豪华的特级奶油炖肉。',
  }),
  botwRecipe({
    priority: 112, id: 'botw_recipe_12_prime_meat_stew', defId: 'dish.prime_meat_stew', name: '精选奶油炖肉',
    slots: [sId('botw:fresh_milk'), sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sAny(sId('botw:raw_prime_meat'), sId('botw:raw_bird_thigh'))],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'meaty', 'savory'], sensation: '精选肉块炖得柔嫩多汁，白酱奶香浓郁。', feedback: '鲜奶与黄油把精选肉块炖得浓香酥软，做好了精选奶油炖肉。',
  }),
  botwRecipe({
    priority: 113, id: 'botw_recipe_13_meat_stew', defId: 'dish.meat_stew', name: '奶油炖肉',
    slots: [sId('botw:fresh_milk'), sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sAny(sId('botw:raw_meat'), sId('botw:raw_bird_drumstick'))],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'savory', 'warm'], sensation: '家常肉块在浓郁白酱中炖得软糯，奶香暖胃。', feedback: '鲜奶黄油炖煮出满满家常奶香，端出一锅热腾腾的奶油炖肉。',
  }),
  botwRecipe({
    priority: 114, id: 'botw_recipe_14_gourmet_meat_curry', defId: 'dish.gourmet_meat_curry', name: '特级牛肉咖喱饭',
    slots: [sId('botw:raw_gourmet_meat'), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'rich', 'umami'], sensation: '特级牛肉脂香融进浓烈暖香咖喱，配米饭极有满足感。', feedback: '雪花牛肉与暖香辛料熬出浓郁咖喱酱，浇在热米饭上成了特级牛肉咖喱饭。',
  }),
  botwRecipe({
    priority: 115, id: 'botw_recipe_15_gourmet_poultry_curry', defId: 'dish.gourmet_poultry_curry', name: '特级嫩鸡咖喱饭',
    slots: [sId('botw:raw_whole_bird'), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'savory', 'aromatic'], sensation: '紧实鲜嫩的鸡肉吸足辛香咖喱汁，与米饭极为相称。', feedback: '鲜鸡肉在暖香咖喱里炖得鲜嫩入味，做成了一大份特级嫩鸡咖喱饭。',
  }),
  botwRecipe({
    priority: 116, id: 'botw_recipe_16_prime_meat_curry', defId: 'dish.prime_meat_curry', name: '精选牛肉咖喱饭',
    slots: [sId('botw:raw_prime_meat'), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'meaty', 'savory'], sensation: '精选牛肉块酥软饱满，辛香咖喱裹满米粒。', feedback: '香料与牛肉炖出厚实咖喱香，浇在米饭上端出精选牛肉咖喱饭。',
  }),
  botwRecipe({
    priority: 117, id: 'botw_recipe_17_prime_poultry_curry', defId: 'dish.prime_poultry_curry', name: '精选禽肉咖喱饭',
    slots: [sId('botw:raw_bird_thigh'), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'savory', 'rich'], sensation: '油脂丰润的鸭腿肉在辛香料下丝毫不腻，越嚼越香。', feedback: '精选禽肉与暖香辛料慢烩成汁，做好了精选禽肉咖喱饭。',
  }),
  botwRecipe({
    priority: 118, id: 'botw_recipe_18_meat_curry', defId: 'dish.meat_curry', name: '家常鲜肉咖喱饭',
    slots: [sId('botw:raw_meat'), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'savory', 'hearty'], sensation: '暖烘烘的家常肉香咖喱拌饭，扎实下饭。', feedback: '鲜肉丁与辛料在锅里炒香焖透，盛出一盘热乎的家常鲜肉咖喱饭。',
  }),
  botwRecipe({
    priority: 119, id: 'botw_recipe_19_poultry_curry', defId: 'dish.poultry_curry', name: '嫩鸡咖喱饭',
    slots: [sId('botw:raw_bird_drumstick'), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'tender', 'savory'], sensation: '嫩鸡肉块柔和了咖喱的辛香，米饭粒粒入味。', feedback: '鸡腿肉与暖香辛料熬成浓汁拌饭，做好了嫩鸡咖喱饭。',
  }),
  botwRecipe({
    priority: 120, id: 'botw_recipe_20_seafood_curry', defId: 'dish.seafood_curry', name: '海鲜咖喱饭',
    slots: [sAny(sId('botw:hearty_blueshell_snail'), sTag('porgy')), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'briny', 'umami'], sensation: '海鲜鲜甜提亮了辛香咖喱，鲜辣开胃。', feedback: '鲜海货撞上暖香辛料，把米饭焖成了浓香四溢的海鲜咖喱饭。',
  }),
  botwRecipe({
    priority: 121, id: 'botw_recipe_21_vegetable_curry', defId: 'dish.vegetable_curry', name: '时蔬咖喱饭',
    slots: [sAny(sTag('carrot'), sTag('pumpkin')), sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'sweet_veg', 'aromatic'], sensation: '胡萝卜与南瓜的自然甘甜平衡了香料微辣，温润顺口。', feedback: '根茎时蔬在暖香辛料中焖得粉甜，做出了一盘时蔬咖喱饭。',
  }),
  botwRecipe({
    priority: 122, id: 'botw_recipe_22_pumpkin_pie', defId: 'dish.pumpkin_pie', name: '香甜南瓜派',
    slots: [sId('botw:fortified_pumpkin'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:goat_butter')],
    flavor: ['sweet', 'buttery', 'baked'], sensation: '酥脆黄油派皮托着绵软甜润的南瓜馅，秋意十足。', feedback: '南瓜泥、砂糖与黄油烤进酥香派皮，端出了金黄的香甜南瓜派。',
  }),
  botwRecipe({
    priority: 123, id: 'botw_recipe_23_carrot_cake', defId: 'dish.carrot_cake', name: '胡萝卜蛋糕',
    slots: [sTag('carrot'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:goat_butter')],
    flavor: ['sweet', 'baked', 'buttery'], sensation: '胡萝卜清甜让黄油蛋糕湿润不腻，麦香温暖。', feedback: '胡萝卜碎伴着黄油面糊烤得蓬松香甜，做出了精致的胡萝卜蛋糕。',
  }),
  botwRecipe({
    priority: 124, id: 'botw_recipe_24_wildberry_crepe', defId: 'dish.wildberry_crepe', name: '野莓可丽饼',
    slots: [sId('botw:fresh_milk'), sId('botw:bird_egg'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:wildberry')],
    flavor: ['sweet', 'berry', 'creamy'], sensation: '薄软奶香蛋饼卷着微酸多汁的山野蓝莓，精致迷人。', feedback: '五种材料细细摊成柔软薄饼再卷入蓝莓果甜，做成了豪华的野莓可丽饼。',
  }),
  botwRecipe({
    priority: 125, id: 'botw_recipe_25_honey_crepe', defId: 'dish.honey_crepe', name: '蜂蜜可丽饼',
    slots: [sId('botw:fresh_milk'), sId('botw:bird_egg'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:courser_bee_honey')],
    flavor: ['honey_sweet', 'creamy', 'egg_rich'], sensation: '松软可丽饼淋满清亮槐花蜜，蛋奶与花蜜香气层层叠起。', feedback: '薄润金黄的蛋奶薄饼淋上槐花蜂蜜，做出了甜润诱人的蜂蜜可丽饼。',
  }),
  botwRecipe({
    priority: 126, id: 'botw_recipe_26_plain_crepe', defId: 'dish.plain_crepe', name: '原味可丽饼',
    slots: [sId('botw:fresh_milk'), sId('botw:bird_egg'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar')],
    flavor: ['sweet', 'milky', 'baked'], sensation: '薄如蝉翼的奶香蛋饼带着微焦甜边，纯粹耐吃。', feedback: '牛奶、鲜蛋与面粉砂糖摊出柔软金黄的薄饼，叠好了原味可丽饼。',
  }),
  botwRecipe({
    priority: 127, id: 'botw_recipe_27_apple_pie', defId: 'dish.apple_pie', name: '苹果派',
    slots: [sId('botw:apple'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:goat_butter')],
    flavor: ['sweet', 'caramelized', 'buttery'], sensation: '焦糖苹果馅在酥脆黄油派壳里热气腾腾，酸甜香浓。', feedback: '苹果糖渍后包入黄油酥皮烤至金黄鼓起，出炉了一份香飘满屋的苹果派。',
  }),
  botwRecipe({
    priority: 128, id: 'botw_recipe_28_nutcake', defId: 'dish.nutcake', name: '香脆坚果蛋糕',
    slots: [sTag('nut'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:goat_butter')],
    flavor: ['nutty', 'sweet', 'buttery'], sensation: '烘烤坚果碎与黄油蛋糕互相衬托，焦香脆口。', feedback: '香脆坚果仁伴着黄油糖糊烤得蓬松金黄，做好了香脆坚果蛋糕。',
  }),
  botwRecipe({
    priority: 129, id: 'botw_recipe_29_egg_tart', defId: 'dish.egg_tart', name: '酥皮蛋挞',
    slots: [sId('botw:bird_egg'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:goat_butter')],
    flavor: ['custard', 'buttery', 'sweet'], sensation: '层层酥皮里盛着颤巍巍的焦糖嫩蛋心，入口即融。', feedback: '黄油面皮托起甜润蛋液烤出焦糖斑点，出炉了香酥诱人的酥皮蛋挞。',
  }),
  botwRecipe({
    priority: 130, id: 'botw_recipe_30_egg_pudding', defId: 'dish.egg_pudding', name: '焦糖鸡蛋布丁',
    slots: [sId('botw:fresh_milk'), sId('botw:bird_egg'), sId('botw:cane_sugar')],
    flavor: ['custard', 'milky', 'sweet'], sensation: '滑嫩如丝的奶蛋布丁在口中轻轻化开，甜润温柔。', feedback: '鲜奶、蛋液与细砂糖慢火凝成嫩滑甜点，端出了一碗焦糖鸡蛋布丁。',
  }),
  botwRecipe({
    priority: 131, id: 'botw_recipe_31_fried_bananas', defId: 'dish.fried_bananas', name: '脆炸香甜香蕉',
    slots: [sId('botw:mighty_bananas'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar')],
    flavor: ['sweet', 'crispy', 'tropical'], sensation: '外皮酥脆微焦，内里香蕉热烫绵软，满口热带甜香。', feedback: '香蕉裹上面粉糖浆煎得金黄酥脆，盛出了一份脆炸香甜香蕉。',
  }),
  botwRecipe({
    priority: 132, id: 'botw_recipe_32_fruit_pie', defId: 'dish.fruit_pie', name: '果香酥派',
    slots: [sTag('fruit'), sId('botw:tabantha_wheat'), sId('botw:cane_sugar'), sId('botw:goat_butter')],
    flavor: ['fruity', 'sweet', 'buttery'], sensation: '温热果馅酸甜多汁，外层黄油酥皮松脆掉渣。', feedback: '鲜果切块包进黄油酥皮烤熟，出炉了一份散发果香的果香酥派。',
  }),
  botwRecipe({
    priority: 133, id: 'botw_recipe_33_meat_pie', defId: 'dish.meat_pie', name: '香酥肉馅派',
    slots: [sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sId('botw:rock_salt'), sTag('meat')],
    flavor: ['savory', 'buttery', 'meaty'], sensation: '咸香黄油派皮咬开后肉汁四溢，扎实满足。', feedback: '鲜肉咸馅封进黄油面皮里烤得金黄酥脆，做成了香酥肉馅派。',
  }),
  botwRecipe({
    priority: 134, id: 'botw_recipe_34_fish_pie', defId: 'dish.fish_pie', name: '海鲜奶油派',
    slots: [sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sId('botw:rock_salt'), sTag('seafood')],
    flavor: ['umami', 'buttery', 'baked'], sensation: '咸香酥脆的黄油派皮裹着海鲜鲜味，层次丰富。', feedback: '海鲜配海盐黄油包进面皮烘烤至金黄，端出了鲜香的海鲜奶油派。',
  }),
  botwRecipe({
    priority: 135, id: 'botw_recipe_35_salmon_meuni_re', defId: 'dish.salmon_meuniere', name: '黄油香煎三文鱼',
    slots: [sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sId('botw:hearty_salmon')],
    flavor: ['buttery', 'umami', 'crispy'], sensation: '裹了薄粉的三文鱼在黄油里煎出酥脆金边，内里肥嫩。', feedback: '三文鱼扑上薄面粉入黄油煎得金黄焦香，做好了黄油香煎三文鱼。',
  }),
  botwRecipe({
    priority: 136, id: 'botw_recipe_36_salmon_risotto', defId: 'dish.salmon_risotto', name: '三文鱼奶油烩饭',
    slots: [sId('botw:hylian_rice'), sId('botw:goat_butter'), sId('botw:rock_salt'), sId('botw:hearty_salmon')],
    flavor: ['creamy', 'buttery', 'umami'], sensation: '三文鱼油脂融入黄油米饭，绵润咸鲜。', feedback: '珍珠大米吸饱黄油与三文鱼的鲜香油脂，焖成了浓郁的三文鱼奶油烩饭。',
  }),
  botwRecipe({
    priority: 137, id: 'botw_recipe_37_crab_risotto', defId: 'dish.crab_risotto', name: '蟹肉奶油烩饭',
    slots: [sId('botw:hylian_rice'), sId('botw:goat_butter'), sId('botw:rock_salt'), sTag('crab')],
    flavor: ['buttery', 'sweet_umami', 'rich'], sensation: '清甜蟹肉拌着咸香黄油烩饭，顺滑鲜美。', feedback: '蟹肉鲜甜渗入黄油炖煮的米粒之中，端出了一盘蟹肉奶油烩饭。',
  }),
  botwRecipe({
    priority: 138, id: 'botw_recipe_38_vegetable_risotto', defId: 'dish.vegetable_risotto', name: '时蔬奶油烩饭',
    slots: [sId('botw:hylian_rice'), sId('botw:goat_butter'), sId('botw:rock_salt'), sAny(sTag('carrot'), sTag('pumpkin'))],
    flavor: ['buttery', 'sweet_veg', 'mild_savory'], sensation: '南瓜胡萝卜的绵甜裹着黄油米香，温和舒心。', feedback: '时蔬丁与米饭在黄油海盐里焖得温软油润，做好了时蔬奶油烩饭。',
  }),
  botwRecipe({
    priority: 139, id: 'botw_recipe_39_mushroom_risotto', defId: 'dish.mushroom_risotto', name: '菌菇奶油烩饭',
    slots: [sId('botw:hylian_rice'), sId('botw:goat_butter'), sId('botw:rock_salt'), sTag('mushroom')],
    flavor: ['earthy', 'buttery', 'umami'], sensation: '菌菇鲜汁被黄油米粒悉数吸收，香气深沉。', feedback: '鲜菇在黄油里煸香后与米饭同焖，做成了鲜美醇厚的菌菇奶油烩饭。',
  }),
  botwRecipe({
    priority: 140, id: 'botw_recipe_40_cream_of_mushroom_soup', defId: 'dish.cream_of_mushroom_soup', name: '奶油蘑菇浓汤',
    slots: [sId('botw:fresh_milk'), sId('botw:rock_salt'), sTag('mushroom'), VEG_HERB_FLOWER],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'mushroom', 'savory'], sensation: '奶白汤底浓滑鲜甜，菌香与草蔬清气交融。', feedback: '菌菇与时蔬在鲜奶海盐中慢慢熬浓，煮出一锅暖呼呼的奶油蘑菇浓汤。',
  }),
  botwRecipe({
    priority: 140.5, id: 'creamy_pumpkin_soup', defId: 'dish.creamy_pumpkin_soup', name: '奶油南瓜浓汤',
    slots: [sId('botw:fresh_milk'), sId('botw:rock_salt'), sTag('pumpkin')],
    strictNoExtraUnique: true,
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'sweet_pumpkin', 'warm'], sensation: '金黄细滑的南瓜奶汤自带自然甜度，温润暖胃。', feedback: '贝贝南瓜在鲜奶和少许海盐里煮化，熬成了一锅香甜顺滑的奶油南瓜浓汤。',
  }),
  botwRecipe({
    priority: 141, id: 'botw_recipe_41_veggie_cream_soup', defId: 'dish.veggie_cream_soup', name: '奶油时蔬浓汤',
    slots: [sId('botw:fresh_milk'), sId('botw:rock_salt'), sAny(sTag('carrot'), sTag('pumpkin'))],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'sweet_veg', 'gentle'], sensation: '甘甜胡萝卜泥融在热鲜奶里，丝滑顺口。', feedback: '根茎时蔬与鲜奶海盐同熬至细腻绵滑，盛出一碗奶油时蔬浓汤。',
  }),
  botwRecipe({
    priority: 142, id: 'botw_recipe_42_creamy_meat_soup', defId: 'dish.creamy_meat_soup', name: '奶油鲜肉浓汤',
    slots: [sId('botw:fresh_milk'), sId('botw:rock_salt'), VEG_HERB_FLOWER, sTag('meat')],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'meaty', 'savory'], sensation: '奶香浓汤里透着鲜肉厚味与蔬菜清鲜，喝完精力充沛。', feedback: '鲜肉和时蔬在鲜奶海盐里慢炖入味，煮出一锅香浓的奶油鲜肉浓汤。',
  }),
  botwRecipe({
    priority: 143, id: 'botw_recipe_43_creamy_seafood_soup', defId: 'dish.creamy_seafood_soup', name: '奶油海鲜浓汤',
    slots: [sId('botw:fresh_milk'), sId('botw:rock_salt'), VEG_HERB_FLOWER, sTag('seafood')],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'briny', 'umami'], sensation: '海鲜咸鲜融进热牛奶与青蔬香气，清爽又不失醇厚。', feedback: '鲜海货和蔬菜在鲜奶海盐中滚沸收浓，炖好了鲜美的奶油海鲜浓汤。',
  }),
  botwRecipe({
    priority: 144, id: 'botw_recipe_44_cream_of_vegetable_soup', defId: 'dish.cream_of_vegetable_soup', name: '奶油蔬菜汤',
    slots: [sId('botw:fresh_milk'), sId('botw:rock_salt'), VEG_HERB_FLOWER],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'fresh_veg', 'mild'], sensation: '清淡爽口的奶香蔬菜热汤，温润不负担。', feedback: '时令蔬叶在加盐鲜奶中轻轻煨熟，端出了一碗清润的奶油蔬菜汤。',
  }),
  botwRecipe({
    priority: 145, id: 'botw_recipe_45_carrot_stew', defId: 'dish.carrot_stew', name: '奶油胡萝卜炖菜',
    slots: [sId('botw:fresh_milk'), sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sTag('carrot')],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['creamy', 'buttery', 'sweet_veg'], sensation: '甜胡萝卜炖得软糯，奶香黄油面酱浓郁裹口。', feedback: '胡萝卜浸在牛奶黄油面糊中慢慢炖软，熬出了香甜浓稠的奶油胡萝卜炖菜。',
  }),
  botwRecipe({
    priority: 146, id: 'botw_recipe_46_mushroom_omelet', defId: 'dish.mushroom_omelet', name: '鲜菇煎蛋卷',
    slots: [sTag('mushroom'), sId('botw:bird_egg'), sId('botw:goat_butter'), sId('botw:rock_salt')],
    flavor: ['egg_rich', 'buttery', 'mushroom'], sensation: '金黄蛋皮嫩滑多汁，包着黄油煸香的鲜蘑菇。', feedback: '黄油煎出松软蛋皮再裹入咸香鲜菇，折好了一份金黄的鲜菇煎蛋卷。',
  }),
  botwRecipe({
    priority: 147.2, id: 'creamy_bacon_pasta', defId: 'dish.creamy_bacon_pasta', name: '奶油培根芝士意面',
    slots: [sTag('pasta'), sTag('bacon'), sAny(sTag('cheese'), sTag('cream'), sTag('milk')), sOpt(sTag('cream')), sOpt(sTag('cheese')), sOpt(sTag('black_pepper')), sOpt(sTag('egg')), sOpt(sTag('butter'))],
    flavor: ['creamy', 'savory', 'smoky'], sensation: '培根咸香融进浓稠芝士奶酱里，紧紧裹住每一根意面。', feedback: '烟熏培根煎出油脂后拌入芝士奶酱与意面收汁，端出了奶油培根芝士意面。',
  }),
  botwRecipe({
    priority: 147.4, id: 'bolognese_pasta', defId: 'dish.bolognese_pasta', name: '番茄肉酱意面',
    slots: [sTag('pasta'), sTag('tomato'), sTag('meat'), sOpt(sTag('onion')), sOpt(sTag('garlic')), sOpt(sTag('cheese')), sOpt(sTag('black_pepper')), sOpt(sTag('cooking_oil'))],
    flavor: ['sweet_tart', 'meaty', 'rich'], sensation: '酸甜浓稠的番茄肉酱挂满筋道意面，饱满满足。', feedback: '熟番茄与肉丁慢炒熬成浓酱再拌入意面，做好了一盘香浓的番茄肉酱意面。',
  }),
  botwRecipe({
    priority: 147, id: 'botw_recipe_47_crab_omelet_with_rice', defId: 'dish.crab_omelet_with_rice', name: '蟹肉滑蛋盖饭',
    slots: [sId('botw:hylian_rice'), sId('botw:bird_egg'), sId('botw:rock_salt'), sTag('crab')],
    flavor: ['umami', 'tender', 'savory'], sensation: '滑嫩蟹肉蛋液盖在热米饭上，鲜甜顺滑。', feedback: '鲜蛋液裹着清甜海蟹肉快炒滑嫩盖饭，端出了热腾腾的蟹肉滑蛋盖饭。',
  }),
  botwRecipe({
    priority: 148, id: 'botw_recipe_48_gourmet_poultry_pilaf', defId: 'dish.gourmet_poultry_pilaf', name: '特级鲜鸡焖饭',
    slots: [sId('botw:raw_whole_bird'), sId('botw:hylian_rice'), sId('botw:bird_egg'), sId('botw:goat_butter')],
    flavor: ['buttery', 'egg_rich', 'umami'], sensation: '整鸡肉汁、黄油与蛋碎焖进米饭，油亮鲜香。', feedback: '整鸡高汤般的鲜汁配黄油碎蛋把大米焖得油亮，盛出了丰盛的特级鲜鸡焖饭。',
  }),
  botwRecipe({
    priority: 149, id: 'botw_recipe_49_prime_poultry_pilaf', defId: 'dish.prime_poultry_pilaf', name: '精选禽肉焖饭',
    slots: [sId('botw:raw_bird_thigh'), sId('botw:hylian_rice'), sId('botw:bird_egg'), sId('botw:goat_butter')],
    flavor: ['buttery', 'rich', 'savory'], sensation: '鸭腿油脂融进黄油蛋焖饭，颗颗分明满口浓香。', feedback: '精选鸭腿肉与黄油蛋液同大米齐焖，做出了香气逼人的精选禽肉焖饭。',
  }),
  botwRecipe({
    priority: 150, id: 'botw_recipe_50_poultry_pilaf', defId: 'dish.poultry_pilaf', name: '黄油鸡肉焖饭',
    slots: [sId('botw:raw_bird_drumstick'), sId('botw:hylian_rice'), sId('botw:bird_egg'), sId('botw:goat_butter')],
    flavor: ['buttery', 'savory', 'warm'], sensation: '鸡肉丁和黄油碎蛋伴着软糯米饭，越嚼越香。', feedback: '鸡腿肉与蛋液在黄油米饭里焖透，出锅了一份暖香扑鼻的黄油鸡肉焖饭。',
  }),
  botwRecipe({
    priority: 151, id: 'botw_recipe_51_vegetable_omelet', defId: 'dish.vegetable_omelet', name: '时蔬煎蛋卷',
    slots: [VEG_HERB_FLOWER, sId('botw:bird_egg'), sId('botw:goat_butter'), sId('botw:rock_salt')],
    flavor: ['buttery', 'egg_rich', 'fresh_veg'], sensation: '软嫩黄油蛋饼包着爽脆时蔬，咸香清新。', feedback: '鲜蛋在黄油锅里凝成嫩饼再卷进时蔬海盐，做出了一卷时蔬煎蛋卷。',
  }),
  botwRecipe({
    priority: 152, id: 'botw_recipe_52_porgy_meuni_re', defId: 'dish.porgy_meuniere', name: '黄油香煎海鲷鱼',
    slots: [sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sTag('porgy')],
    flavor: ['buttery', 'crispy', 'umami'], sensation: '海鲷鱼肉紧实鲜甜，裹粉黄油煎出金脆外壳。', feedback: '海鲷鱼扑上面粉入黄油煎到两面焦香，端上了黄油香煎海鲷鱼。',
  }),
  botwRecipe({
    priority: 153, id: 'botw_recipe_53_seafood_meuni_re', defId: 'dish.seafood_meuniere', name: '黄油香煎海鲜',
    slots: [sId('botw:tabantha_wheat'), sId('botw:goat_butter'), sTag('seafood')],
    flavor: ['buttery', 'crispy', 'briny'], sensation: '海货扑粉煎得外酥里嫩，黄油奶香四溢。', feedback: '海鲜薄裹面粉在黄油锅里煎至金黄焦脆，做好了黄油香煎海鲜。',
  }),
  botwRecipe({
    priority: 154, id: 'botw_recipe_54_seafood_fried_rice', defId: 'dish.seafood_fried_rice', name: '海鲜炒饭',
    slots: [sId('botw:hylian_rice'), sId('botw:rock_salt'), sAny(sId('botw:hearty_blueshell_snail'), sTag('porgy'))],
    flavor: ['savory', 'umami', 'toasted'], sensation: '米粒炒得干爽粒粒跳跃，海鲜与海盐吊出满满鲜气。', feedback: '大火快炒海货、珍珠大米与海盐，出锅了一大盘喷香的海鲜炒饭。',
  }),
  botwRecipe({
    priority: 155, id: 'botw_recipe_55_curry_pilaf', defId: 'dish.curry_pilaf', name: '香料黄油焖饭',
    slots: [sId('botw:hylian_rice'), sId('botw:goron_spice'), sId('botw:goat_butter')],
    flavor: ['spicy', 'buttery', 'aromatic'], sensation: '黄油中和了香料燥感，米饭金黄喷香。', feedback: '暖香辛料和黄油把米饭炒焖得金黄诱人，盛出了香料黄油焖饭。',
  }),
  botwRecipe({
    priority: 156, id: 'botw_recipe_56_gourmet_meat_and_rice_bowl', defId: 'dish.gourmet_meat_and_rice_bowl', name: '特级照烧牛肉饭',
    slots: [sAny(sId('botw:raw_gourmet_meat'), sId('botw:raw_whole_bird')), sId('botw:hylian_rice'), sId('botw:rock_salt')],
    flavor: ['umami', 'rich', 'savory'], sensation: '特级鲜肉脂香伴着海盐直接浸透米饭，扎实满足。', feedback: '特级肉片煎出肉汁铺在热米饭上撒海盐，做好了特级照烧牛肉饭。',
  }),
  botwRecipe({
    priority: 157, id: 'botw_recipe_57_prime_meat_and_rice_bowl', defId: 'dish.prime_meat_and_rice_bowl', name: '精选牛肉盖饭',
    slots: [sAny(sId('botw:raw_prime_meat'), sId('botw:raw_bird_thigh')), sId('botw:hylian_rice'), sId('botw:rock_salt')],
    flavor: ['meaty', 'savory', 'hearty'], sensation: '精选肉片咸鲜多汁，米饭热烫饱满。', feedback: '精选鲜肉与海盐焖出肉汁盖上米饭，端出一碗精选牛肉盖饭。',
  }),
  botwRecipe({
    priority: 158, id: 'botw_recipe_58_meat_and_rice_bowl', defId: 'dish.meat_and_rice_bowl', name: '家常鲜肉盖饭',
    slots: [sAny(sId('botw:raw_meat'), sId('botw:raw_bird_drumstick')), sId('botw:hylian_rice'), sId('botw:rock_salt')],
    flavor: ['savory', 'warm', 'hearty'], sensation: '朴实耐吃的咸香鲜肉盖饭，热乎顶饱。', feedback: '鲜肉用海盐煎香铺满米饭碗面，盛出了暖胃的家常鲜肉盖饭。',
  }),
  botwRecipe({
    priority: 158.5, id: 'seafood_egg_fried_rice', defId: 'dish.seafood_egg_fried_rice', name: '海鲜蛋炒饭',
    slots: [sId('botw:hylian_rice'), sId('botw:bird_egg'), sTag('seafood')],
    flavor: ['umami', 'egg_rich', 'toasted'], sensation: '金黄蛋花裹着米粒与弹嫩海鲜，锅气十足。', feedback: '鲜蛋与海货下锅配米饭大火翻炒，盛出了一盘粒粒金黄的海鲜蛋炒饭。',
  }),
  botwRecipe({
    priority: 159, id: 'botw_recipe_59_fried_egg_and_rice', defId: 'dish.fried_egg_and_rice', name: '金黄蛋炒饭',
    slots: [sId('botw:hylian_rice'), sId('botw:bird_egg')],
    flavor: ['egg_rich', 'toasted', 'mild'], sensation: '简单耐吃的蛋裹米饭，热腾腾带着蛋香。', feedback: '蛋液与米饭在炒锅里快炒松散，做出了经典金黄蛋炒饭。',
  }),
  botwRecipe({
    priority: 160, id: 'botw_recipe_60_meaty_rice_balls', defId: 'dish.meaty_rice_balls', name: '鲜肉饭团',
    slots: [sId('botw:hylian_rice'), sTag('meat')],
    flavor: ['savory', 'meaty', 'staple'], sensation: '软糯米饭包着咸香肉馅，握在手里暖暖实实。', feedback: '鲜肉煎熟后揉进温热米饭团里，捏好了扎实的鲜肉饭团。',
  }),
  botwRecipe({
    priority: 161, id: 'botw_recipe_61_seafood_rice_balls', defId: 'dish.seafood_rice_balls', name: '海鲜饭团',
    slots: [sId('botw:hylian_rice'), sTag('fish')],
    flavor: ['umami', 'savory', 'staple'], sensation: '鱼鲜浸透软糯米粒，咸香爽口。', feedback: '鲜鱼肉撕碎伴入温热米饭团，做成了鲜美的海鲜饭团。',
  }),
  botwRecipe({
    priority: 162, id: 'botw_recipe_62_mushroom_rice_balls', defId: 'dish.mushroom_rice_balls', name: '菌菇饭团',
    slots: [sId('botw:hylian_rice'), sTag('mushroom')],
    flavor: ['earthy', 'umami', 'staple'], sensation: '鲜菇汁水渗入米饭，口感柔和清新。', feedback: '煎出香气的菌菇拌入珍珠米捏紧，做好了菌菇饭团。',
  }),
  botwRecipe({
    priority: 163, id: 'botw_recipe_63_veggie_rice_balls', defId: 'dish.veggie_rice_balls', name: '时蔬饭团',
    slots: [sId('botw:hylian_rice'), VEG_HERB_FLOWER],
    flavor: ['fresh_veg', 'mild', 'staple'], sensation: '清淡爽口的菜香米团，轻盈不腻。', feedback: '时蔬碎伴着热米饭捏成团，做出了一盘清香的时蔬饭团。',
  }),
  botwRecipe({
    priority: 164, id: 'botw_recipe_64_hot_buttered_apple', defId: 'dish.hot_buttered_apple', name: '黄油烤苹果',
    slots: [sId('botw:apple'), sId('botw:goat_butter')],
    flavor: ['buttery', 'sweet', 'caramelized'], sensation: '苹果在融化的黄油里煎烤得边缘焦甜，香气扑鼻。', feedback: '黄油融进烤软的苹果瓣里，出锅了一份香浓的黄油烤苹果。',
  }),
  botwRecipe({
    priority: 165, id: 'botw_recipe_65_meat_stuffed_pumpkin', defId: 'dish.meat_stuffed_pumpkin', name: '鲜肉酿南瓜',
    slots: [sId('botw:fortified_pumpkin'), sTag('meat')],
    flavor: ['sweet_savory', 'meaty', 'rich'], sensation: '绵甜南瓜壳托着多汁咸鲜肉馅，甜咸恰到好处。', feedback: '肉馅填进贝贝南瓜慢火烤透，端出了一整颗鲜肉酿南瓜。',
  }),
  botwRecipe({
    priority: 166, id: 'botw_recipe_66_glazed_meat', defId: 'dish.glazed_meat', name: '蜜汁烤肉',
    slots: [sTag('meat'), sId('botw:courser_bee_honey')],
    flavor: ['honey_sweet', 'savory', 'glazed'], sensation: '蜂蜜在肉块表层焦糖化出亮色，外甜脆内多汁。', feedback: '槐花蜜刷在鲜肉上烤出亮泽糖釉，做成了香喷喷的蜜汁烤肉。',
  }),
  botwRecipe({
    priority: 167, id: 'botw_recipe_67_glazed_seafood', defId: 'dish.glazed_seafood', name: '蜜汁海鲜',
    slots: [sTag('seafood'), sId('botw:courser_bee_honey')],
    flavor: ['honey_sweet', 'umami', 'glazed'], sensation: '花蜜焦香提亮海产鲜味，微甜回鲜。', feedback: '蜂蜜在热锅里给海鲜裹上琥珀色糖釉，做好了蜜汁海鲜。',
  }),
  botwRecipe({
    priority: 168, id: 'botw_recipe_68_glazed_mushrooms', defId: 'dish.glazed_mushrooms', name: '蜜汁烤菌菇',
    slots: [sTag('mushroom'), sId('botw:courser_bee_honey')],
    flavor: ['honey_sweet', 'earthy', 'glazed'], sensation: '菌菇弹韧吸饱蜜汁焦糖，咸甜奇巧。', feedback: '鲜菇淋上槐花蜂蜜煎烤收汁，盛出了一份蜜汁烤菌菇。',
  }),
  botwRecipe({
    priority: 169, id: 'botw_recipe_69_glazed_veggies', defId: 'dish.glazed_veggies', name: '蜜汁嫩时蔬',
    slots: [VEG_HERB_FLOWER, sId('botw:courser_bee_honey')],
    flavor: ['honey_sweet', 'fresh_veg', 'glazed'], sensation: '嫩蔬菜裹着微甜亮泽蜜汁，清甜爽口。', feedback: '时蔬在锅中快速裹上一层暖甜蜜汁，做好了蜜汁嫩时蔬。',
  }),
  botwRecipe({
    priority: 170, id: 'botw_recipe_70_curry_rice', defId: 'dish.curry_rice', name: '暖香咖喱饭',
    slots: [sId('botw:hylian_rice'), sId('botw:goron_spice')],
    flavor: ['spicy', 'aromatic', 'warm'], sensation: '辛香复合香料煮成的热咖喱拌饭，简单暖身。', feedback: '暖香辛料熬成浓汁浇上珍珠米，做成了一盘暖香咖喱饭。',
  }),
  botwRecipe({
    priority: 171, id: 'botw_recipe_71_honeyed_apple', defId: 'dish.honeyed_apple', name: '蜂蜜烤苹果',
    slots: [sId('botw:apple'), sId('botw:courser_bee_honey')],
    flavor: ['honey_sweet', 'fruity', 'caramelized'], sensation: '酸甜烤苹果浸满槐花花蜜，软糯香甜。', feedback: '苹果块在蜂蜜里焖烤至金红透明，端出了蜂蜜烤苹果。',
  }),
  botwRecipe({
    priority: 172, id: 'botw_recipe_72_honeyed_fruits', defId: 'dish.honeyed_fruits', name: '蜂蜜渍水果',
    slots: [sTag('fruit'), sId('botw:courser_bee_honey')],
    flavor: ['honey_sweet', 'fruity', 'soft'], sensation: '热水果渗出的果汁与花蜜拌在一起，清甜暖心。', feedback: '水果切块伴着槐花蜂蜜温火收汁，做好了蜂蜜渍水果。',
  }),
  botwRecipe({
    priority: 173, id: 'botw_recipe_73_gourmet_spiced_meat_skewer', defId: 'dish.gourmet_spiced_meat_skewer', name: '特级香辛烤肉串',
    slots: [sId('botw:raw_gourmet_meat'), sId('botw:goron_spice')],
    flavor: ['spicy', 'rich', 'meaty'], sensation: '特级雪花肉汁被辛香料激得香气四溢，外焦里嫩。', feedback: '雪花牛肉撒上暖香辛料大火炙烤，端出了特级香辛烤肉串。',
  }),
  botwRecipe({
    priority: 174, id: 'botw_recipe_74_prime_spiced_meat_skewer', defId: 'dish.prime_spiced_meat_skewer', name: '精选香辛烤肉串',
    slots: [sId('botw:raw_prime_meat'), sId('botw:goron_spice')],
    flavor: ['spicy', 'meaty', 'savory'], sensation: '精选肉块沾满辛香微辣，嚼劲与肉汁俱佳。', feedback: '精选牛肉配暖香辛料烤出焦边，做好了精选香辛烤肉串。',
  }),
  botwRecipe({
    priority: 175, id: 'botw_recipe_75_spiced_meat_skewer', defId: 'dish.spiced_meat_skewer', name: '香辛烤肉串',
    slots: [sId('botw:raw_meat'), sId('botw:goron_spice')],
    flavor: ['spicy', 'savory', 'smoky'], sensation: '鲜香惹味的家常香料烤肉，热气腾腾。', feedback: '鲜肉撒满暖香辛料烤熟，端出了惹味的香辛烤肉串。',
  }),
  botwRecipe({
    priority: 176, id: 'botw_recipe_76_fragrant_mushroom_saut', defId: 'dish.fragrant_mushroom_saute', name: '香料爆炒菌菇',
    slots: [sTag('mushroom'), sId('botw:goron_spice')],
    flavor: ['spicy', 'earthy', 'aromatic'], sensation: '菌菇弹滑多汁，带着暖香辛料的干香微辣。', feedback: '鲜菇下锅配辛料大火快炒出香，盛出了香料爆炒菌菇。',
  }),
  botwRecipe({
    priority: 170, id: 'garlic_broccoli', defId: 'dish.garlic_broccoli', name: '蒜蓉西兰花',
    slots: [sTag('broccoli'), sTag('garlic'), sOpt(sTag('salt')), sOpt(sTag('cooking_oil')), sOpt(sTag('soy_sauce'))],
    flavor: ['garlic', 'fresh_veg', 'savory'], sensation: '翠绿西兰花清脆爽口，带着扑鼻的爆香蒜蓉味。', feedback: '蒜瓣爆香后下西兰花大火快炒出锅，端出了一盘翠绿爽脆的蒜蓉西兰花。',
  }),
  botwRecipe({
    priority: 171, id: 'braised_eggplant', defId: 'dish.braised_eggplant', name: '红烧茄子',
    slots: [sTag('eggplant'), sAny(sTag('soy_sauce'), sTag('garlic'), sTag('scallion')), sOpt(sTag('garlic')), sOpt(sTag('scallion')), sOpt(sTag('cooking_oil')), sOpt(sTag('sugar')), sOpt(sTag('salt'))],
    flavor: ['savory', 'umami', 'tender'], sensation: '紫长茄烧得绵软入味，裹满鲜亮咸香的酱汁。', feedback: '茄条过油煸软再伴着蒜葱生抽收汁，烧好了一盘下饭的红烧茄子。',
  }),
  botwRecipe({
    priority: 172, id: 'onion_scrambled_eggs', defId: 'dish.onion_scrambled_eggs', name: '洋葱炒蛋',
    slots: [sTag('onion'), sTag('egg'), sOpt(sTag('salt')), sOpt(sTag('soy_sauce')), sOpt(sTag('cooking_oil')), sOpt(sTag('scallion'))],
    flavor: ['aromatic', 'egg_rich', 'savory'], sensation: '洋葱煸炒后的清甜配上松软蛋块，香气朴实下饭。', feedback: '紫皮洋葱炒软出甜香后淋入鲜蛋翻炒，做好了热乎的洋葱炒蛋。',
  }),
  botwRecipe({
    priority: 173, id: 'beef_potato_stew', defId: 'dish.beef_potato_stew', name: '土豆炖牛肉',
    slots: [sAny(sTag('prime_meat'), sTag('gourmet_meat')), sTag('potato'), sOpt(sTag('water')), sOpt(sTag('carrot')), sOpt(sTag('onion')), sOpt(sTag('soy_sauce')), sOpt(sTag('salt'))],
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    flavor: ['meaty', 'rich', 'hearty'], sensation: '土豆炖得沙糯起沙，牛肉酥烂入味，浓汁拌饭一绝。', feedback: '黄心土豆吸饱了牛肉酱汁炖得绵软浓香，出锅了一大份土豆炖牛肉。',
  }),
  botwRecipe({
    priority: 177, id: 'botw_recipe_77_herb_saut', defId: 'dish.herb_saute', name: '蒜香时蔬小炒',
    slots: [VEG_HERB_FLOWER, sId('botw:goron_spice')],
    flavor: ['aromatic', 'fresh_veg', 'savory'], sensation: '脆嫩叶菜裹着复合辛香，带着热闹的家常锅气。', feedback: '时蔬在暖香辛料里快速翻炒出锅，做好了爽脆的蒜香时蔬小炒。',
  }),
  botwRecipe({
    priority: 178, id: 'botw_recipe_78_salt_grilled_gourmet_meat', defId: 'dish.salt_grilled_gourmet_meat', name: '海盐煎特级牛排',
    slots: [sAny(sId('botw:raw_gourmet_meat'), sId('botw:raw_whole_bird')), sId('botw:rock_salt')],
    flavor: ['umami', 'rich', 'salted'], sensation: '粗海盐只负责吊出特级鲜肉本身浓郁丰沛的肉香。', feedback: '雪花肉撒上粗海盐旺火煎香锁汁，做好了海盐煎特级牛排。',
  }),
  botwRecipe({
    priority: 179, id: 'botw_recipe_79_salt_grilled_prime_meat', defId: 'dish.salt_grilled_prime_meat', name: '海盐煎精选牛排',
    slots: [sAny(sId('botw:raw_prime_meat'), sId('botw:raw_bird_thigh')), sId('botw:rock_salt')],
    flavor: ['savory', 'meaty', 'salted'], sensation: '海盐衬得肉汁格外清鲜，表皮焦香扎实。', feedback: '精选肉排抹海盐煎至外焦内嫩，盛出了海盐煎精选牛排。',
  }),
  botwRecipe({
    priority: 180, id: 'botw_recipe_80_salt_grilled_meat', defId: 'dish.salt_grilled_meat', name: '海盐烤肉',
    slots: [sAny(sId('botw:raw_meat'), sId('botw:raw_bird_drumstick')), sId('botw:rock_salt')],
    flavor: ['savory', 'salted', 'warm'], sensation: '简单的盐烤鲜肉，咸鲜适口。', feedback: '鲜肉撒上海盐煎烤入味，端出了喷香的海盐烤肉。',
  }),
  botwRecipe({
    priority: 181, id: 'botw_recipe_81_crab_stir_fry', defId: 'dish.crab_stir_fry', name: '香辣炒海蟹',
    slots: [sTag('crab'), sId('botw:goron_spice')],
    flavor: ['spicy', 'sweet_umami', 'aromatic'], sensation: '蟹肉甜鲜被暖香辛料衬得火热鲜亮。', feedback: '海蟹肉伴着暖香辛料猛火爆炒，做出了香气四溢的香辣炒海蟹。',
  }),
  botwRecipe({
    priority: 182, id: 'botw_recipe_82_salt_grilled_crab', defId: 'dish.salt_grilled_crab', name: '海盐烤蟹',
    slots: [sTag('crab'), sId('botw:rock_salt')],
    flavor: ['briny', 'sweet_umami', 'salted'], sensation: '海盐烘出蟹肉本真的清甜海味，鲜美纯粹。', feedback: '海蟹肉撒上海盐炙烤至微焦，盛出了一盘原汁原味的海盐烤蟹。',
  }),
  botwRecipe({
    priority: 183, id: 'botw_recipe_83_salt_grilled_fish', defId: 'dish.salt_grilled_fish', name: '盐烤鲜鱼',
    slots: [sTag('fish'), sId('botw:rock_salt')],
    flavor: ['briny', 'crispy', 'umami'], sensation: '盐粒把鱼皮烤得咸脆，内里鱼肉雪白细嫩。', feedback: '鲜鱼表面抹匀海盐煎烤至金黄酥脆，做好了盐烤鲜鱼。',
  }),
  botwRecipe({
    priority: 183.5, id: 'pan_seared_sea_bass', defId: 'dish.pan_seared_sea_bass', name: '香煎海鲈鱼',
    slots: [sTag('sea_fish'), sAny(sTag('butter'), sTag('lemon'), sTag('spice'))],
    flavor: ['buttery', 'umami', 'crispy'], sensation: '鱼皮香脆微焦，鲈鱼肉雪白多汁，伴着清亮香气。', feedback: '鲜海鲈鱼入锅慢煎至两面金黄，出锅了一盘外酥里嫩的香煎海鲈鱼。',
  }),
  botwRecipe({
    priority: 184, id: 'botw_recipe_84_wheat_bread', defId: 'dish.wheat_bread', name: '麦香海盐面包',
    slots: [sId('botw:tabantha_wheat'), sId('botw:rock_salt')],
    flavor: ['baked', 'grain', 'mild_salted'], sensation: '外皮微韧带着淡咸麦香，内里蓬松暖软。', feedback: '面粉加海盐揉匀烤出焦脆麦壳，出炉了一只麦香海盐面包。',
  }),
  botwRecipe({
    priority: 185, id: 'botw_recipe_85_salt_grilled_greens', defId: 'dish.salt_grilled_greens', name: '盐烤时蔬',
    slots: [VEG_HERB_FLOWER, sId('botw:rock_salt')],
    flavor: ['fresh_veg', 'salted', 'clean'], sensation: '海盐吊出蔬菜清甜，清爽利口。', feedback: '时令蔬菜轻撒海盐煎熟，端出了一盘爽口的盐烤时蔬。',
  }),
  botwRecipe({
    priority: 186, id: 'botw_recipe_86_salt_grilled_mushrooms', defId: 'dish.salt_grilled_mushrooms', name: '海盐烤菌菇',
    slots: [sTag('mushroom'), sId('botw:rock_salt')],
    flavor: ['earthy', 'umami', 'salted'], sensation: '烤菌菇伞里蓄满咸鲜菇汁，一口鲜嫩。', feedback: '鲜菇撒点海盐干煎出汁，做好了鲜嫩多汁的海盐烤菌菇。',
  }),
  botwRecipe({
    priority: 187, id: 'botw_recipe_87_copious_meat_skewers', defId: 'dish.copious_meat_skewers', name: '丰盛烤肉拼盘',
    slots: [ALL_MEAT_SLOT, ALL_MEAT_SLOT, ALL_MEAT_SLOT, ALL_MEAT_SLOT],
    flavor: ['meaty', 'rich', 'smoky'], sensation: '四种不同鲜肉同炉炙烤，肉汁与焦香层层叠加。', feedback: '四种肉品齐聚一锅炙烤出诱人焦色，端出了豪华的丰盛烤肉拼盘。',
  }),
  botwRecipe({
    priority: 188, id: 'botw_recipe_88_copious_fried_wild_greens', defId: 'dish.copious_fried_wild_greens', name: '丰盛时蔬拼盘',
    slots: [VEG_HERB_FLOWER, VEG_HERB_FLOWER, VEG_HERB_FLOWER, VEG_HERB_FLOWER],
    flavor: ['fresh_veg', 'herbal', 'vibrant'], sensation: '四种不同蔬菜与草叶交织出清新饱满的田园滋味。', feedback: '四种时蔬花草大火快炒出锅，拼成了色彩丰盈的丰盛时蔬拼盘。',
  }),
  botwRecipe({
    priority: 189, id: 'botw_recipe_89_copious_simmered_fruit', defId: 'dish.copious_simmered_fruit', name: '丰盛炖水果拼盘',
    slots: [sTag('fruit'), sTag('fruit'), sTag('fruit'), sTag('fruit')],
    flavor: ['fruity', 'sweet', 'rich'], sensation: '四种鲜果慢熬出的复合果香浓甜多汁，酸甜平衡。', feedback: '四种水果在锅里炖出浓郁果浆，盛出了一大份丰盛炖水果拼盘。',
  }),
  botwRecipe({
    priority: 190, id: 'botw_recipe_90_copious_mushroom_skewers', defId: 'dish.copious_mushroom_skewers', name: '丰盛烤菌菇拼盘',
    slots: [sTag('mushroom'), sTag('mushroom'), sTag('mushroom'), sTag('mushroom')],
    flavor: ['earthy', 'umami', 'aromatic'], sensation: '四重菌菇鲜香在口腔里层层绽放，弹韧多汁。', feedback: '四种不同菌菇齐齐煎烤出深沉山野菌鲜，端出了丰盛烤菌菇拼盘。',
  }),
  botwRecipe({
    priority: 191, id: 'botw_recipe_91_copious_fish_skewers', defId: 'dish.copious_fish_skewers', name: '丰盛烤鱼拼盘',
    slots: [sTag('fish'), sTag('fish'), sTag('fish'), sTag('fish')],
    flavor: ['briny', 'umami', 'crispy'], sensation: '四种海鱼各具风味，鱼皮焦脆鱼肉鲜甜。', feedback: '四色鲜鱼在灶台上一同烤至金黄酥香，呈上了豪华的丰盛烤鱼拼盘。',
  }),
  botwRecipe({
    priority: 192, id: 'botw_recipe_92_fried_wild_greens', defId: 'dish.fried_wild_greens', name: '清炒时蔬',
    slots: [sTag('vegetable'), VEG_HERB_FLOWER],
    flavor: ['fresh_veg', 'clean', 'warm'], sensation: '两种蔬叶相映成趣，清爽嫩脆。', feedback: '手边鲜蔬快炒出翠绿清香，端上了一盘清爽的清炒时蔬。',
  }),
  botwRecipe({
    priority: 193, id: 'botw_recipe_93_gourmet_meat_and_seafood_fry', defId: 'dish.gourmet_meat_and_seafood_fry', name: '特级海陆双拼炒',
    slots: [sAny(sId('botw:raw_gourmet_meat'), sId('botw:raw_whole_bird')), sTag('seafood')],
    flavor: ['umami', 'rich', 'meaty'], sensation: '特级肉脂香遇上海鲜甘甜，鲜度翻倍。', feedback: '特级鲜肉与海鲜同锅猛火快炒，做出了鲜美异常的特级海陆双拼炒。',
  }),
  botwRecipe({
    priority: 194, id: 'botw_recipe_94_prime_meat_and_seafood_fry', defId: 'dish.prime_meat_and_seafood_fry', name: '精选海陆小炒',
    slots: [sAny(sId('botw:raw_prime_meat'), sId('botw:raw_bird_thigh')), sTag('seafood')],
    flavor: ['umami', 'meaty', 'savory'], sensation: '精选肉片与鲜海货互借鲜香，饱满咸鲜。', feedback: '精选鲜肉搭配海鲜同炒收汁，端出了丰盛的精选海陆小炒。',
  }),
  botwRecipe({
    priority: 195, id: 'botw_recipe_95_meat_and_seafood_fry', defId: 'dish.meat_and_seafood_fry', name: '家常海陆小炒',
    slots: [sAny(sId('botw:raw_meat'), sId('botw:raw_bird_drumstick')), sTag('seafood')],
    flavor: ['savory', 'umami', 'warm'], sensation: '海鲜与家常鲜肉一起出锅，鲜香下饭。', feedback: '鲜肉与海货在热锅里炒出满满鲜香，做好了家常海陆小炒。',
  }),
  botwRecipe({
    priority: 196, id: 'botw_recipe_96_pepper_steak', defId: 'dish.pepper_steak', name: '甜椒爆炒鲜肉',
    slots: [sTag('meat'), sId('botw:spicy_pepper')],
    flavor: ['spicy', 'meaty', 'warm'], sensation: '微辣甜椒的脆香裹着热肉汁，让人全身暖洋洋的。', feedback: '甜椒与鲜肉旺火快炒出辣香，做好了甜椒爆炒鲜肉。',
  }),
  botwRecipe({
    priority: 197, id: 'botw_recipe_97_pepper_seafood', defId: 'dish.pepper_seafood', name: '甜椒炒海鲜',
    slots: [sTag('seafood'), sId('botw:spicy_pepper')],
    flavor: ['spicy', 'briny', 'warm'], sensation: '微辣甜椒去除了海产寒意，鲜辣开胃。', feedback: '红亮甜椒配海鲜爆炒出锅，端出了热辣鲜香的甜椒炒海鲜。',
  }),
  botwRecipe({
    priority: 198, id: 'botw_recipe_98_steamed_meat', defId: 'dish.steamed_meat', name: '清蒸鲜肉',
    slots: [VEG_HERB_FLOWER, sTag('meat')],
    flavor: ['tender', 'herbal', 'meaty'], sensation: '垫着菜叶蒸熟的鲜肉鲜嫩多汁，清香不油腻。', feedback: '鲜肉铺在蔬叶上温柔蒸熟，做出了一盘鲜嫩的清蒸鲜肉。',
  }),
  botwRecipe({
    priority: 199, id: 'botw_recipe_99_steamed_fish', defId: 'dish.steamed_fish', name: '清蒸鲜鱼',
    slots: [VEG_HERB_FLOWER, sTag('fish')],
    flavor: ['tender', 'clean', 'umami'], sensation: '草蔬清气渗进雪白鱼肉，嫩滑鲜甜。', feedback: '鲜鱼搭时蔬草叶细火清蒸，端出了一盘原汁原味的清蒸鲜鱼。',
  }),
  botwRecipe({
    priority: 200, id: 'botw_recipe_100_steamed_mushrooms', defId: 'dish.steamed_mushrooms', name: '清蒸鲜菌菇',
    slots: [VEG_HERB_FLOWER, sTag('mushroom')],
    flavor: ['earthy', 'fresh_veg', 'clean'], sensation: '菌菇原汁与菜香清甜融合，轻盈温润。', feedback: '鲜菌菇伴着蔬叶清蒸熟透，盛出了清鲜的清蒸鲜菌菇。',
  }),
  botwRecipe({
    priority: 201, id: 'botw_recipe_101_steamed_fruit', defId: 'dish.steamed_fruit', name: '草叶蒸水果',
    slots: [VEG_HERB_FLOWER, sTag('fruit')],
    flavor: ['fruity', 'herbal', 'sweet'], sensation: '水果软糯香甜，末尾带着一点草叶清韵。', feedback: '水果裹着清香草叶蒸得绵软温热，做好了草叶蒸水果。',
  }),
  botwRecipe({
    priority: 202, id: 'botw_recipe_102_fish_and_mushroom_skewer', defId: 'dish.fish_and_mushroom_skewer', name: '鲜鱼菌菇烤串',
    slots: [sTag('fish'), sTag('mushroom')],
    flavor: ['umami', 'earthy', 'toasted'], sensation: '鱼鲜与菌鲜双鲜叠加，烤得微焦香嫩。', feedback: '鲜鱼块与菌菇串着煎烤熟透，端出了鲜鱼菌菇烤串。',
  }),
  botwRecipe({
    priority: 203, id: 'botw_recipe_103_meat_and_mushroom_skewer', defId: 'dish.meat_and_mushroom_skewer', name: '鲜肉菌菇烤串',
    slots: [sTag('meat'), sTag('mushroom')],
    flavor: ['meaty', 'earthy', 'savory'], sensation: '鲜菇吸满烤肉油脂，一口肉香一口菇汁。', feedback: '鲜肉配蘑菇烤得滋滋作响，做好了鲜肉菌菇烤串。',
  }),
  botwRecipe({
    priority: 204, id: 'botw_recipe_104_fruit_and_mushroom_mix', defId: 'dish.fruit_and_mushroom_mix', name: '果香菌菇小炒',
    slots: [sTag('fruit'), sTag('mushroom')],
    flavor: ['sweet_savory', 'fruity', 'earthy'], sensation: '鲜果柔甜意外衬出菌菇滑嫩，风味奇妙融洽。', feedback: '水果与鲜菇同锅轻炒收汁，盛出了一份风味别致的果香菌菇小炒。',
  }),
  botwRecipe({
    priority: 204.5, id: 'braised_tofu', defId: 'dish.braised_tofu', name: '家常烧豆腐',
    slots: [sTag('tofu'), sOpt(sTag('soy_sauce')), sOpt(sTag('scallion')), sOpt(sTag('garlic')), sOpt(sTag('cooking_oil'))],
    flavor: ['savory', 'tender', 'umami'], sensation: '嫩豆腐外微焦里滑嫩，吸满葱蒜酱香。', feedback: '嫩豆腐切块慢煎再淋入酱汁葱香微焖，做好了一盘家常烧豆腐。',
  }),
  botwRecipe({
    priority: 205, id: 'botw_recipe_105_meat_skewer', defId: 'dish.meat_skewer', name: '香烤鲜肉串',
    slots: [sTag('meat')],
    flavor: ['meaty', 'toasted', 'savory'], sensation: '纯正扎实的热烤肉块，带着焦香肉汁。', feedback: '鲜肉在灶台上煎烤得外微焦内多汁，做好了香烤鲜肉串。',
  }),
  botwRecipe({
    priority: 206, id: 'botw_recipe_106_seafood_skewer', defId: 'dish.seafood_skewer', name: '鲜烤蟹贝串',
    slots: [sAny(sTag('crab'), sTag('snail'))],
    flavor: ['briny', 'sweet_umami', 'toasted'], sensation: '蟹肉螺肉烤得紧实弹牙，海风咸鲜扑鼻。', feedback: '海蟹或螺肉在灶台上烤出焦香，端出了鲜烤蟹贝串。',
  }),
  botwRecipe({
    priority: 207, id: 'botw_recipe_107_fish_skewer', defId: 'dish.fish_skewer', name: '香烤鲜鱼串',
    slots: [sTag('fish')],
    flavor: ['umami', 'toasted', 'briny'], sensation: '鱼肉烤至金黄松软，带着单纯干净的海鱼鲜气。', feedback: '鲜鱼在热锅上煎烤熟透，盛出了一盘香烤鲜鱼串。',
  }),
  botwRecipe({
    priority: 207.5, id: 'tomato_scrambled_eggs', defId: 'dish.tomato_scrambled_eggs', name: '番茄炒蛋',
    slots: [sTag('tomato'), sId('botw:bird_egg'), sOpt(sTag('salt'))],
    strictNoExtraUnique: true,
    flavor: ['sweet_tart', 'egg_rich', 'warm'], sensation: '酸甜多汁的熟番茄裹着蓬松嫩蛋块，家常又下饭。', feedback: '番茄炒出浓汁再拌入金黄滑蛋，做好了一盘亲切暖胃的番茄炒蛋。',
  }),
  botwRecipe({
    priority: 208, id: 'botw_recipe_108_omelet', defId: 'dish.omelet', name: '金黄煎蛋卷',
    slots: [sId('botw:bird_egg')],
    flavor: ['egg_rich', 'soft', 'mild'], sensation: '蓬松绵软的蛋卷带着微焦边缘，蛋香纯粹温暖。', feedback: '蛋液入锅摊平轻折，做出了一份金黄蓬松的金黄煎蛋卷。',
  }),
  {
    priority: 208.5,
    tier: 'category',
    id: 'fruit_baked_pastry',
    defId: 'dish.fruit_baked_pastry',
    name: '果香烘烤点心',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['baked', 'fruit'],
      allowedTags: ['edible', 'grain', 'bread', 'baked', 'sweet', 'fruit', 'culinary_fruit', 'apple', 'berry', 'strawberry', 'wildberry', 'banana', 'melon', 'citrus', 'lemon', 'orange', 'peach', 'pear', 'grape', 'mango', 'cherry', 'sour', 'herb', 'mint', 'aromatic', 'cinnamon', 'brown_sugar', 'sugar', 'cream', 'butter', 'dairy', 'fat', 'seasoning'],
      minInputs: 2,
      maxInputs: 5,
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
  botwRecipe({
    priority: 209, id: 'botw_recipe_109_mushroom_skewer', defId: 'dish.mushroom_skewer', name: '香烤菌菇串',
    slots: [sTag('mushroom'), sTag('mushroom')],
    flavor: ['earthy', 'umami', 'warm'], sensation: '两种鲜菇一同煎烤，鲜汁饱满。', feedback: '菌菇下锅煎出浓郁菌香，做好了一盘香烤菌菇串。',
  }),
  botwRecipe({
    priority: 210, id: 'botw_recipe_110_fried_wild_greens', defId: 'dish.fried_wild_greens', name: '清炒时蔬',
    slots: [VEG_HERB_FLOWER, VEG_HERB_FLOWER],
    flavor: ['herbal', 'fresh_veg', 'clean'], sensation: '草叶与蔬菜清香交融，爽口温和。', feedback: '两样草蔬快炒出清香气，盛出了清炒时蔬。',
  }),
  botwRecipe({
    priority: 211, id: 'botw_recipe_111_simmered_fruit', defId: 'dish.simmered_fruit', name: '慢炖水果拼盘',
    slots: [sTag('fruit'), sTag('fruit')],
    flavor: ['sweet', 'fruity', 'soft'], sensation: '多种鲜果炖煮得软糯多汁，果香浓郁。', feedback: '鲜果在锅里慢火炖软出汁，盛出了一份慢炖水果拼盘。',
  }),
  botwRecipe({
    priority: 212, id: 'botw_recipe_112_milk', defId: 'dish.warm_milk', name: '温热鲜奶',
    slots: [sId('botw:fresh_milk'), sOpt(sTag('water'))],
    strictNoExtraUnique: true,
    appliances: ['kitchen-stove', 'tea-kettle'], affordances: ['cook', 'brew'],
    kind: 'water', portions: 2, recovery: 1320, temperatureDelta: 180,
    flavor: ['milky', 'warm', 'gentle'], sensation: '温度正好的醇白鲜奶，顺喉暖胃。', feedback: '鲜牛奶温火热出细腻奶香，倒出了一杯温热鲜奶。',
  }),
  botwRecipe({
    priority: 213, id: 'botw_recipe_113_mushroom_skewer', defId: 'dish.mushroom_skewer', name: '香烤菌菇串',
    slots: [sTag('mushroom')],
    flavor: ['earthy', 'umami', 'mild'], sensation: '热乎弹软的烤菌菇，保留了原本菌鲜。', feedback: '鲜菇在灶台上烤出微微焦香，做好了香烤菌菇串。',
  }),
  botwRecipe({
    priority: 213.5, id: 'botw_recipe_115_saut_ed_peppers', defId: 'dish.sauteed_peppers', name: '香炒甜椒',
    slots: [sId('botw:spicy_pepper'), sAnyOpt, sAnyOpt, sAnyOpt, sAnyOpt],
    strictNoExtraUnique: true,
    flavor: ['spicy', 'sweet_veg', 'warm'], sensation: '热甜椒微辣脆甜，带着令人浑身发热的暖意。', feedback: '甜椒在热锅里煸得表皮微皱出香，端出了热腾腾的香炒甜椒。',
  }),
  {
    priority: 213.8,
    tier: 'category',
    id: 'seafood_skewer_or_soup',
    defId: 'dish.seafood_dish',
    name: '海味小炒',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['seafood'],
      allowedTags: ['edible', 'seafood', 'fish', 'sea_fish', 'salmon', 'porgy', 'trout', 'shrimp', 'crab', 'snail', 'squid', 'scallop', 'clam', 'seaweed', 'vegetable', 'garlic', 'ginger', 'scallion', 'onion', 'herb', 'mint', 'aromatic', 'savory', 'soy_sauce', 'vinegar', 'cooking_oil', 'black_pepper', 'spice', 'salt', 'seasoning', 'tofu', 'soy', 'water', 'liquid', 'potable'],
      minInputs: 1,
      maxInputs: 5,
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
  botwRecipe({
    priority: 214, id: 'botw_recipe_114_fried_wild_greens', defId: 'dish.fried_wild_greens', name: '清炒时蔬',
    slots: [VEG_HERB_FLOWER],
    flavor: ['fresh_veg', 'clean', 'mild'], sensation: '翠绿爽口的简单素炒，保留着野菜蔬叶的清甜。', feedback: '把时蔬快速炒熟装盘，端出了清炒时蔬。',
  }),
  botwRecipe({
    priority: 216, id: 'botw_recipe_116_simmered_fruit', defId: 'dish.simmered_fruit', name: '慢炖水果拼盘',
    slots: [sTag('fruit')],
    flavor: ['sweet', 'soft', 'fruity'], sensation: '果块炖煮得偏软多汁，甜味柔和。', feedback: '水果在锅里炖得温热绵软，盛出了一份慢炖水果拼盘。',
  }),
  botwRecipe({
    priority: 221, id: 'botw_recipe_121_saut_ed_nuts', defId: 'dish.sauteed_nuts', name: '香炒坚果',
    slots: [sTag('nut'), sOpt(sTag('nut'))],
    strictNoExtraUnique: true,
    flavor: ['nutty', 'toasted', 'crispy'], sensation: '烘香的坚果脆响耐嚼，越嚼越香。', feedback: '坚果仁在热锅里烘出浓浓坚果油香，盛出了一小碟香炒坚果。',
  }),
  botwRecipe({
    priority: 233, id: 'botw_recipe_133_honey_candy', defId: 'dish.honey_candy', name: '蜂蜜糖',
    slots: [sId('botw:courser_bee_honey'), sAnyOpt, sAnyOpt, sAnyOpt, sAnyOpt],
    strictNoExtraUnique: true,
    flavor: ['honey_sweet', 'caramelized', 'rich'], sensation: '浓稠凝成糖块的槐花蜂蜜，甜度饱满却带有花香。', feedback: '槐花蜂蜜慢火熬稠后凝成金亮甜块，做好了香甜的蜂蜜糖。',
  }),

  // --- Layer 4: Kettle Porridges & Broth Soups (water base + rice / meat / seafood / vegetables / mushrooms) ---
  botwRecipe({
    priority: 247, id: 'seafood_noodle_soup', defId: 'dish.seafood_noodle_soup', name: '海鲜汤面',
    slots: [sTag('water'), sTag('noodles'), sTag('seafood'), sOpt(sTag('salt')), sOpt(VEG_HERB_FLOWER)],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'food', portions: 2, recovery: 1500, temperatureDelta: 210,
    flavor: ['umami', 'briny', 'warm'], sensation: '鲜亮海鲜清汤衬着爽滑手擀面，鲜香热乎。', feedback: '海鲜吊出鲜美清汤再煮熟手擀面条，盛出了一大碗热气腾腾的海鲜汤面。',
  }),
  botwRecipe({
    priority: 248, id: 'tomato_egg_noodles', defId: 'dish.tomato_egg_noodles', name: '番茄鸡蛋面',
    slots: [sTag('noodles'), sTag('tomato'), sTag('egg'), sOpt(sTag('water')), sOpt(sTag('salt')), sOpt(sTag('scallion'))],
    appliances: ['tea-kettle', 'kitchen-stove'], affordances: ['brew', 'cook'],
    kind: 'food', portions: 2, recovery: 1480, temperatureDelta: 210,
    flavor: ['sweet_tart', 'egg_rich', 'warm'], sensation: '红润酸甜的番茄蛋汤裹着劲道面条，家常又暖胃。', feedback: '番茄炒出浓汁配嫩滑蛋花浇在手擀面上，做好了一碗番茄鸡蛋面。',
  }),
  botwRecipe({
    priority: 249, id: 'scallion_noodles', defId: 'dish.scallion_noodles', name: '阳春清汤面',
    slots: [sTag('water'), sTag('noodles'), sOpt(sTag('scallion')), sOpt(sTag('soy_sauce')), sOpt(sTag('salt')), sOpt(sTag('egg')), sOpt(sTag('greens'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'food', portions: 2, recovery: 1380, temperatureDelta: 200,
    flavor: ['clean', 'savory', 'aromatic'], sensation: '清澈酱油葱花汤底衬出面条爽滑麦香，朴素舒坦。', feedback: '滚水煮熟手擀面再撒入香葱酱油点鲜，端出了一碗清香的阳春清汤面。',
  }),
  botwRecipe({
    priority: 249.5, id: 'red_bean_oatmeal', defId: 'dish.red_bean_oatmeal', name: '香甜红豆燕麦粥',
    slots: [sAny(sTag('water'), sTag('milk')), sTag('oats'), sTag('red_bean'), sOpt(sTag('water')), sOpt(sTag('sugar')), sOpt(sTag('honey'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'food', portions: 2, recovery: 1450, temperatureDelta: 200,
    flavor: ['sweet', 'grain', 'creamy'], sensation: '绵密红豆沙融在浓稠燕麦粥里，温润饱腹。', feedback: '红豆和燕麦片细火熬到软糯浓稠，煮好了一锅香甜红豆燕麦粥。',
  }),
  botwRecipe({
    priority: 250, id: 'seafood_porridge', defId: 'dish.seafood_porridge', name: '暖胃海鲜粥',
    slots: [sTag('water'), sTag('rice'), sTag('seafood'), sOpt(sTag('salt')), sOpt(VEG_HERB_FLOWER)],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'food', portions: 2, recovery: 1480, temperatureDelta: 210,
    flavor: ['umami', 'warm', 'soothing'], sensation: '米花熬得绵密顺滑，海鲜与清汤的鲜美温和落胃。', feedback: '大米在热水中慢慢熬稠，融入海鲜鲜甜，煮出了一锅暖胃海鲜粥。',
  }),
  botwRecipe({
    priority: 255, id: 'meat_porridge', defId: 'dish.meat_porridge', name: '暖心肉粥',
    slots: [sTag('water'), sTag('rice'), sTag('meat'), sOpt(sTag('salt')), sOpt(VEG_HERB_FLOWER)],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'food', portions: 2, recovery: 1480, temperatureDelta: 210,
    flavor: ['savory', 'warm', 'soothing'], sensation: '细腻白粥吸满肉香，温暖实在，极好消化。', feedback: '清水米粥小火熬出米油再融进鲜肉丁，煮好了一锅暖心肉粥。',
  }),
  botwRecipe({
    priority: 260, id: 'veggie_porridge', defId: 'dish.veggie_porridge', name: '清香时蔬米粥',
    slots: [sTag('water'), sTag('rice'), sAny(sTag('vegetable'), sTag('mushroom')), sOpt(sTag('salt')), sOpt(sTag('egg'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'food', portions: 2, recovery: 1420, temperatureDelta: 200,
    flavor: ['mild', 'fresh_veg', 'soothing'], sensation: '清淡微甜的菜香米粥，热乎舒坦，夜里喝正合适。', feedback: '蔬菜菌菇伴着米粒慢熬成绵滑热粥，煮好了一锅清香时蔬米粥。',
  }),
  botwRecipe({
    priority: 265, id: 'plain_rice_porridge', defId: 'dish.plain_rice_porridge', name: '原味白米粥',
    slots: [sTag('water'), sTag('rice'), sOpt(sTag('salt'))],
    strictNoExtraUnique: true,
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'food', portions: 2, recovery: 1350, temperatureDelta: 190,
    flavor: ['clean', 'grain', 'soothing'], sensation: '绵软米油泛着清甜稻香，简简单单却十分养胃。', feedback: '清水慢慢熬开了珍珠大米，煮出了一锅冒着热气的原味白米粥。',
  }),
  botwRecipe({
    priority: 270, id: 'mushroom_chicken_soup', defId: 'dish.mushroom_chicken_soup', name: '菌菇嫩鸡汤',
    slots: [sTag('water'), sTag('poultry'), sTag('mushroom'), sOpt(sTag('salt')), sOpt(sTag('spice'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1480, temperatureDelta: 220,
    flavor: ['umami', 'earthy', 'warm'], sensation: '鸡汤清亮不油腻，带着浓郁山野菌菇鲜香。', feedback: '鸡肉和菌菇在清水里细火慢煲，熬出了一壶鲜美清润的菌菇嫩鸡汤。',
  }),
  botwRecipe({
    priority: 275, id: 'tomato_egg_soup', defId: 'dish.tomato_egg_soup', name: '番茄蛋花汤',
    slots: [sTag('water'), sTag('tomato'), sTag('egg'), sOpt(sTag('salt')), sOpt(sTag('greens'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1400, temperatureDelta: 210,
    flavor: ['sweet_tart', 'egg_rich', 'light'], sensation: '酸甜亮红的番茄汤底飘着轻盈蛋花，清爽开胃。', feedback: '番茄滚出酸甜汤底再淋出绵柔蛋花，煮好了一壶番茄蛋花汤。',
  }),
  botwRecipe({
    priority: 271, id: 'fish_tofu_soup', defId: 'dish.fish_tofu_soup', name: '鲜鱼豆腐汤',
    slots: [sTag('water'), sTag('fish'), sTag('tofu'), sOpt(sTag('salt')), sOpt(sTag('ginger')), sOpt(sTag('scallion'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1480, temperatureDelta: 220,
    flavor: ['umami', 'tender', 'warm'], sensation: '奶白鲜鱼汤里卧着颤巍巍的嫩豆腐，鲜滑温润。', feedback: '鲜鱼与嫩豆腐在热水里滚出浓白鲜汤，盛出了一壶鲜鱼豆腐汤。',
  }),
  botwRecipe({
    priority: 272, id: 'seaweed_tofu_soup', defId: 'dish.seaweed_tofu_soup', name: '海带豆腐汤',
    slots: [sTag('water'), sTag('seaweed'), sTag('tofu'), sOpt(sTag('salt')), sOpt(sTag('scallion')), sOpt(sTag('soy_sauce'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1400, temperatureDelta: 210,
    flavor: ['briny', 'clean', 'tender'], sensation: '清澈海带汤配着嫩滑豆腐，鲜爽不腻。', feedback: '海藻和嫩豆腐在热水里滚开提鲜，煮出了一壶清爽的海带豆腐汤。',
  }),
  botwRecipe({
    priority: 280, id: 'seaweed_fish_soup', defId: 'dish.seaweed_fish_soup', name: '海带鲜鱼汤',
    slots: [sTag('water'), sTag('fish'), sTag('seaweed'), sOpt(sTag('salt')), sOpt(sTag('radish'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1460, temperatureDelta: 220,
    flavor: ['briny', 'umami', 'clean'], sensation: '海藻的滑润海香配着鱼汤清鲜，仿佛喝进一阵温暖海风。', feedback: '鲜鱼和海藻在热水中滚出清鲜汤色，熬好了海带鲜鱼汤。',
  }),
  botwRecipe({
    priority: 285, id: 'seafood_broth_soup', defId: 'dish.seafood_broth_soup', name: '鲜美海鲜汤',
    slots: [sTag('water'), sTag('seafood'), sOpt(sTag('salt')), sOpt(VEG_HERB_FLOWER), sOpt(sTag('mushroom'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1420, temperatureDelta: 220,
    flavor: ['briny', 'umami', 'warm'], sensation: '清澈热汤里尽是海产本真的鲜甜暖意。', feedback: '海鲜在水锅里咕嘟滚出鲜香热汤，盛好了一壶鲜美海鲜汤。',
  }),
  botwRecipe({
    priority: 286, id: 'pork_rib_radish_soup', defId: 'dish.pork_rib_radish_soup', name: '排骨萝卜汤',
    slots: [sTag('water'), sTag('pork_rib'), sTag('radish'), sOpt(sTag('salt')), sOpt(sTag('ginger')), sOpt(sTag('scallion'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1500, temperatureDelta: 220,
    flavor: ['meaty', 'sweet_veg', 'warm'], sensation: '清甜白萝卜化解了排骨油脂，汤色清鲜暖胃。', feedback: '猪排骨与白萝卜块慢煲出清甜醇汤，熬好了一壶排骨萝卜汤。',
  }),
  botwRecipe({
    priority: 288, id: 'meat_broth_soup', defId: 'dish.meat_broth_soup', name: '浓香热肉汤',
    slots: [sTag('water'), sTag('meat'), sOpt(sTag('salt')), sOpt(VEG_HERB_FLOWER), sOpt(sTag('mushroom'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1440, temperatureDelta: 220,
    flavor: ['meaty', 'savory', 'warm'], sensation: '扎实醇厚的热肉汤，喝上一口浑身发暖。', feedback: '鲜肉在热水中慢慢熬出醇浓汤底，煮好了浓香热肉汤。',
  }),
  botwRecipe({
    priority: 290, id: 'veggie_broth_soup', defId: 'dish.veggie_broth_soup', name: '清甜时蔬鲜汤',
    slots: [sTag('water'), sAny(sTag('vegetable'), sTag('mushroom')), sOpt(sTag('salt')), sOpt(sTag('egg')), sOpt(sTag('herb'))],
    appliances: ['tea-kettle'], affordances: ['brew'],
    kind: 'water', portions: 2, recovery: 1360, temperatureDelta: 200,
    flavor: ['fresh_veg', 'clean', 'warm'], sensation: '清澈甘甜的蔬菜鲜汤，顺喉解渴又暖肚。', feedback: '时蔬菌菇在热水中煮出清甜汤汁，盛出了清甜时蔬鲜汤。',
  }),

  // --- Layer 5: Seaside Category Fallbacks ---
  {
    priority: 300,
    tier: 'category',
    id: 'fruit_herb_tea',
    defId: 'dish.fruit_herb_tea',
    name: '花果草本热茶',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['water', 'fruit', 'herb'],
      allowedTags: [
        'water', 'liquid', 'potable', 'edible',
        'fruit', 'culinary_fruit', 'apple', 'berry', 'strawberry', 'wildberry', 'banana', 'melon', 'citrus', 'lemon', 'orange', 'peach', 'pear', 'grape', 'mango', 'cherry', 'sour', 'sweet',
        'herb', 'mint', 'aromatic', 'flower', 'floral', 'tea', 'jasmine_tea', 'green_tea', 'black_tea', 'oolong_tea', 'matcha', 'chamomile', 'rose', 'osmanthus', 'ginger', 'spicy', 'vegetable', 'scallion',
        'honey', 'sugar', 'brown_sugar', 'cinnamon', 'seasoning',
      ],
      minInputs: 3,
      maxInputs: 5,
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
    priority: 310,
    tier: 'category',
    id: 'warm_fruit_tea',
    defId: 'dish.warm_fruit_tea',
    name: '温热果茶',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['water', 'fruit'],
      allowedTags: [
        'water', 'liquid', 'potable', 'edible',
        'fruit', 'culinary_fruit', 'apple', 'berry', 'strawberry', 'wildberry', 'banana', 'melon', 'citrus', 'lemon', 'orange', 'peach', 'pear', 'grape', 'mango', 'cherry', 'sour', 'sweet',
        'honey', 'sugar', 'brown_sugar', 'cinnamon', 'aromatic', 'seasoning',
      ],
      minInputs: 2,
      maxInputs: 5,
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
    priority: 320,
    tier: 'category',
    id: 'herbal_infusion',
    defId: 'dish.herbal_infusion',
    name: '清香草本热饮',
    appliances: ['tea-kettle'],
    affordances: ['brew'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['water', 'herb'],
      allowedTags: [
        'water', 'liquid', 'potable', 'edible',
        'herb', 'mint', 'aromatic', 'sweet', 'floral', 'flower', 'tea',
        'jasmine_tea', 'green_tea', 'black_tea', 'oolong_tea', 'matcha', 'chamomile', 'rose', 'osmanthus', 'ginger', 'spicy', 'vegetable', 'scallion',
        'honey', 'sugar', 'brown_sugar', 'cinnamon', 'seasoning',
      ],
      minInputs: 2,
      maxInputs: 5,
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
    priority: 330,
    tier: 'category',
    id: 'toasted_grain_plate',
    defId: 'dish.toasted_grain_plate',
    name: '热烤主食拼盘',
    appliances: ['kitchen-stove'],
    affordances: ['cook'],
    formula: {
      rule: 'subset_tags',
      requireAll: ['grain'],
      allowedTags: ['edible', 'grain', 'rice', 'bread', 'wheat', 'flour', 'noodles', 'pasta', 'oats', 'red_bean', 'bean', 'baked', 'staple', 'savory', 'sweet', 'herb', 'aromatic', 'butter', 'dairy', 'cheese', 'cream', 'yogurt', 'fat', 'cooking_oil', 'salt', 'sugar', 'brown_sugar', 'honey', 'cinnamon', 'soy_sauce', 'vinegar', 'black_pepper', 'spice', 'sesame', 'seasoning'],
      minInputs: 1,
      maxInputs: 5,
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
    priority: 340,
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
      maxInputs: 5,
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

  // --- Layer 6: Final Dubious Fallback ---
  {
    priority: 999,
    tier: 'dubious',
    id: 'dubious_mishmash',
    defId: 'dish.dubious_mishmash',
    name: '可疑的黑暗料理',
    appliances: ['kitchen-stove', 'tea-kettle'],
    affordances: ['cook', 'brew'],
    formula: { rule: 'fallback', minInputs: 1, maxInputs: 5 },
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
  if (entity.fixed) {
    return {
      defId: entity.defId ?? 'item.custom',
      name: entity.name ?? '',
      tags: ['non_cookable'],
      materialKey: `non:${entity.id ?? entity.defId}`,
    };
  }

  const def = getDef(entity.defId);
  if (entity.isVessel || def?.category === 'vessel') {
    return {
      defId: entity.defId ?? 'vessel.custom',
      name: entity.name ?? '盛水容器',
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
      return {
        defId: entity.defId,
        name: entity.name,
        tags,
        materialKey: aliasMatch.id,
      };
    }
  }

  let materialKey;
  if (entity.defId && !GENERIC_CUSTOM_DEFS.has(entity.defId)) {
    if (tags.includes('water')) {
      materialKey = 'water_bucket';
    } else if (entity.defId === 'herb.fresh_mint_leaf') {
      materialKey = 'ingredient.mint';
    } else if (entity.defId === 'food.apple_basket') {
      materialKey = 'ingredient.apple';
    } else {
      materialKey = entity.defId;
    }
  } else {
    materialKey = `${entity.name ?? ''}:${tags.slice().sort().join(',')}`;
  }

  return {
    defId: entity.defId ?? 'item.custom',
    name: entity.name ?? def?.defaultName ?? '食材',
    tags,
    materialKey,
  };
}

function normalizeAppliance({ applianceId, applianceDefId, affordance }) {
  if (
    applianceDefId === 'fixture.cookware.pot' ||
    applianceDefId === 'fixture.cookware.kettle' ||
    applianceId === 'tea-kettle'
  ) {
    return 'tea-kettle';
  }
  if (
    applianceDefId === 'fixture.cookware.pan' ||
    applianceDefId === 'fixture.cookware.stove' ||
    applianceId === 'kitchen-stove'
  ) {
    return 'kitchen-stove';
  }
  return affordance === 'brew' ? 'tea-kettle' : 'kitchen-stove';
}

function matchesSlotCond(mat, cond) {
  if (!cond) return false;
  if (Array.isArray(cond.anyOf)) {
    if (cond.anyOf.length === 0) return true;
    return cond.anyOf.some(sub => matchesSlotCond(mat, sub));
  }
  if (Array.isArray(cond.allOf)) {
    return cond.allOf.every(sub => matchesSlotCond(mat, sub));
  }
  if (cond.defId && mat.defId !== cond.defId) return false;
  if (cond.tag && !mat.tags.includes(cond.tag)) return false;
  if (cond.notTag && mat.tags.includes(cond.notTag)) return false;
  if (Array.isArray(cond.requireTags) && !cond.requireTags.every(t => mat.tags.includes(t))) return false;
  return true;
}

function matchUniqueSlots(uniqueMats, slots, strictNoExtraUnique) {
  const reqSlots = [];
  const optSlots = [];
  for (const s of slots) {
    if (s.optional) optSlots.push(s);
    else reqSlots.push(s);
  }
  if (uniqueMats.length < reqSlots.length) return false;
  if (strictNoExtraUnique && uniqueMats.length > reqSlots.length + optSlots.length) return false;

  const used = new Array(uniqueMats.length).fill(false);

  function matchOptional(matIdx, usedOptMask) {
    while (matIdx < uniqueMats.length && used[matIdx]) matIdx++;
    if (matIdx >= uniqueMats.length) return true;
    const mat = uniqueMats[matIdx];
    for (let j = 0; j < optSlots.length; j++) {
      if ((usedOptMask & (1 << j)) !== 0) continue;
      if (matchesSlotCond(mat, optSlots[j])) {
        if (matchOptional(matIdx + 1, usedOptMask | (1 << j))) return true;
      }
    }
    return false;
  }

  function matchRequired(slotIdx) {
    if (slotIdx === reqSlots.length) {
      return strictNoExtraUnique ? matchOptional(0, 0) : true;
    }
    const slot = reqSlots[slotIdx];
    for (let i = 0; i < uniqueMats.length; i++) {
      if (used[i]) continue;
      if (!matchesSlotCond(uniqueMats[i], slot)) continue;
      used[i] = true;
      if (matchRequired(slotIdx + 1)) return true;
      used[i] = false;
    }
    return false;
  }

  return matchRequired(0);
}

function evaluateSeasideCraft({ applianceId, applianceDefId, affordance, items, maxInputs = 5 }) {
  const cap = Number.isSafeInteger(maxInputs) && maxInputs >= 1 ? maxInputs : 5;
  if (!Array.isArray(items) || items.length === 0 || items.length > cap) {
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
  const hasMilk = mats.some(m => m.tags.includes('milk'));
  const hasLiquidBase = hasWater || hasMilk;
  const hasNonWater = mats.some(m => !m.tags.includes('water'));

  if (appliance === 'tea-kettle' && !hasLiquidBase) {
    return { ok: false, reasonCode: 'INCOMPATIBLE' };
  }
  if (appliance === 'kitchen-stove' && hasWater && !hasNonWater) {
    return { ok: false, reasonCode: 'INCOMPATIBLE' };
  }

  // BotW "merge duplicates" by materialKey
  const uniqueMap = new Map();
  const keyCounts = new Map();
  for (const m of mats) {
    if (!uniqueMap.has(m.materialKey)) uniqueMap.set(m.materialKey, m);
    keyCounts.set(m.materialKey, (keyCounts.get(m.materialKey) ?? 0) + 1);
  }
  const uniqueMats = [...uniqueMap.values()];
  const duplicateWaste = mats.length > uniqueMats.length;
  const consumedSummary = {
    totalInputs: mats.length,
    uniqueMaterials: uniqueMats.length,
    duplicateCount: mats.length - uniqueMats.length,
    items: uniqueMats.map(m => ({
      materialKey: m.materialKey,
      name: m.name,
      count: keyCounts.get(m.materialKey) ?? 1,
    })),
    wasteHint: duplicateWaste ? '投入的多份相同食材融进了同一锅，只做成了一份。' : null,
  };

  const hasSweetFruit = uniqueMats.some(m => m.tags.includes('fruit') && m.tags.includes('sweet'));
  const hasRawProtein = uniqueMats.some(m => m.tags.includes('meat') || m.tags.includes('seafood'));
  const hasSavoryStaple = uniqueMats.some(m => m.tags.includes('rice'));

  for (const recipe of RECIPES) {
    if (!recipe.appliances.includes(appliance) || !recipe.affordances.includes(affordance)) continue;
    const f = recipe.formula;
    if (mats.length < f.minInputs || mats.length > f.maxInputs) continue;

    let matched = false;
    if (f.rule === 'any_tag') {
      matched = f.requireTags.some(t => allTags.has(t));
    } else if (f.rule === 'sweet_fruit_protein_clash') {
      matched = hasLiquidBase && hasSweetFruit && hasRawProtein;
    } else if (f.rule === 'sweet_fruit_savory_clash') {
      matched = hasSweetFruit && (hasRawProtein || hasSavoryStaple);
    } else if (f.rule === 'exact_tags') {
      const hasAll = f.allOf.every(t => allTags.has(t));
      const exactSet = uniqueMats.every(m => f.allOf.some(t => m.tags.includes(t)));
      matched = hasAll && (f.allowExtraUnique || exactSet);
    } else if (f.rule === 'unique_slots') {
      matched = (!f.matchGuard || f.matchGuard(uniqueMats, mats)) &&
        matchUniqueSlots(uniqueMats, f.slots, !!f.strictNoExtraUnique);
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
        duplicateWaste,
        consumedSummary,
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

// A recipe only describes a transformation. References, rights, occupancy and
// writes remain with object-rules; no names, aliases or prose authorize inputs.
const evaluators = new WeakMap();
const incompatible = () => ({ ok: false, reasonCode: 'INCOMPATIBLE' });
const invalid = () => ({ ok: false, reasonCode: 'INVALID_ARGUMENT' });

function packEvaluator(pack) {
  const catalog = createCatalogRegistry(pack);
  const byTemplate = new Map();
  for (const recipe of pack.recipes) {
    for (const template of recipe.applianceTemplates) {
      if (!byTemplate.has(template)) byTemplate.set(template, new Map());
      const byAction = byTemplate.get(template);
      if (!byAction.has(recipe.affordance)) byAction.set(recipe.affordance, []);
      byAction.get(recipe.affordance).push(recipe);
    }
  }
  function inputBounds(template, affordance, cap = 5) {
    let minInputs = 6, maxInputs = 0;
    for (const r of byTemplate.get(template)?.get(affordance) ?? []) {
      if (r.minInputs > cap) continue;
      minInputs = Math.min(minInputs, r.minInputs);
      maxInputs = Math.max(maxInputs, Math.min(r.maxInputs, cap));
    }
    return minInputs <= maxInputs ? { minInputs, maxInputs } : null;
  }
  function evaluate({ applianceDefId, applianceTemplate, affordance, items, maxInputs = 5 }) {
    if (!Number.isSafeInteger(maxInputs) || !Array.isArray(items) || !items.length || items.length > Math.min(5, maxInputs)) return invalid();
    const appliance = catalog.getDef(applianceDefId)?.fixture;
    if (applianceDefId != null && (!appliance?.affordances.includes(affordance) ||
        (applianceTemplate != null && appliance.template !== applianceTemplate))) return incompatible();
    const recipes = byTemplate.get(applianceTemplate ?? appliance?.template)?.get(affordance);
    if (!recipes) return incompatible();
    const counts = new Map(), tags = new Set();
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || !item.id) return invalid();
      const def = catalog.getDef(item.defId);
      if (!def || !['material', 'consumable', 'item'].includes(def.kind)) return incompatible();
      const count = (counts.get(item.id) ?? 0) + 1;
      const available = item.availablePortions ?? 1;
      if (!Number.isSafeInteger(available) || count > available) return { ok: false, reasonCode: 'INSUFFICIENT_QUANTITY' };
      counts.set(item.id, count);
      for (const tag of def.defaultTags) tags.add(tag);
      for (const tag of item.tags ?? []) tags.add(tag);
    }
    // Declaration order is the stable precedence between overlapping recipes.
    const recipe = recipes.find(r => items.length >= r.minInputs && items.length <= r.maxInputs && r.requiredTags.every(t => tags.has(t)));
    if (!recipe) return incompatible();
    const output = catalog.getDef(recipe.outputDefId);
    if (!output || !['material', 'consumable', 'item'].includes(output.kind)) return incompatible();
    const kind = output.consumable?.kind ?? output.kind;
    const portions = recipe.outputPortions ?? output.consumable?.portions ?? 1;
    if (!['food', 'water', 'ingredient', 'material', 'item'].includes(kind) || output.category === 'vessel' ||
        !Number.isSafeInteger(portions) || portions < 1 || portions > 1000 ||
        !Number.isSafeInteger(recipe.durationSec) || recipe.durationSec < 0) return incompatible();
    return {
      ok: true, recipeId: recipe.id, durationSec: recipe.durationSec, duplicateWaste: false,
      output: {
        defId: output.defId, name: output.name, kind, portions,
        flavorTags: recipe.flavorTags ?? [], feedback: `制成了${output.name}。`,
      },
    };
  }
  return Object.freeze(Object.assign(evaluate, { evaluateCraft: evaluate, inputBounds, craftRecipeList: () => pack.recipes }));
}

const seasideEvaluator = Object.freeze(Object.assign(evaluateSeasideCraft, {
  evaluateCraft: evaluateSeasideCraft, craftRecipeList: () => RECIPES,
}));

export function createCraftEvaluator(pack = null) {
  if (!pack || pack.id === 'preset.seaside') return seasideEvaluator;
  if (!evaluators.has(pack)) evaluators.set(pack, packEvaluator(pack));
  return evaluators.get(pack);
}

export function evaluateCraft(input, pack) {
  return createCraftEvaluator(pack)(input);
}

export function craftRecipeList(pack) {
  return createCraftEvaluator(pack).craftRecipeList();
}
