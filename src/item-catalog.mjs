// Versioned static entity definition catalog (defId -> traits, tags, salienceTier, defaults).
// Adding new items/fixtures only requires extending this catalog—no SQLite CHECK rebuilds.

import { catalogPack, inactiveDefinition } from './world-pack-context.mjs';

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
  Object.freeze({
    id: 'cookware_pan',
    name: '炒锅 / 煎烤灶台',
    defId: 'fixture.cookware.pan',
    affordances: Object.freeze(['cook', 'discard']),
    defaultCapacity: 1,
    maxCapacity: 1,
  }),
  Object.freeze({
    id: 'cookware_pot',
    name: '水锅 / 煮茶壶',
    defId: 'fixture.cookware.pot',
    affordances: Object.freeze(['brew', 'discard']),
    defaultCapacity: 1,
    maxCapacity: 1,
  }),
  Object.freeze({ id: 'shelf', name: '公共书架', defaultCapacity: 8, maxCapacity: 16 }),
  Object.freeze({ id: 'noteboard', name: '公告留言板', defaultCapacity: 16, maxCapacity: 16 }),
]);

// Keep legacy 'cookware' alias valid for backward-compatible callers/tests/migrations.
const VALID_TEMPLATES = new Set([...FIXTURE_TEMPLATES.map(t => t.id), 'cookware']);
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

const stdIng = (defId, name, group, groupLabel, description, defaultTags, salienceTier = 3) => ({
  defId,
  name,
  group,
  groupLabel,
  description,
  salienceTier,
  defaultTags,
});

export const STANDARD_INGREDIENTS = Object.freeze([
  // 1. 茶饮花草与咖啡（6）
  stdIng('ingredient.jasmine_tea', '茉莉花茶', 'tea_coffee', '茶饮花草与咖啡', '窨制清雅茉莉花香的茶叶，适合沸水慢泡或搭配鲜奶。', ['edible', 'tea', 'jasmine_tea', 'flower', 'herb', 'floral', 'aromatic']),
  stdIng('ingredient.green_tea', '碧螺绿茶', 'tea_coffee', '茶饮花草与咖啡', '嫩芽炒制的清鲜绿茶，茶汤碧润，回甘清爽。', ['edible', 'tea', 'green_tea', 'herb', 'aromatic']),
  stdIng('ingredient.black_tea', '祁门红茶', 'tea_coffee', '茶饮花草与咖啡', '全发酵红茶茶叶，茶汤红亮醇厚，单煮或配奶都很温润。', ['edible', 'tea', 'black_tea', 'herb', 'aromatic']),
  stdIng('ingredient.chamomile', '洋甘菊花', 'tea_coffee', '茶饮花草与咖啡', '晒干的金色洋甘菊花瓣，带有淡淡苹果般的柔和花草香。', ['edible', 'flower', 'herb', 'chamomile', 'floral', 'aromatic']),
  stdIng('ingredient.mint', '鲜薄荷叶', 'tea_coffee', '茶饮花草与咖啡', '青翠舒展的薄荷叶片，揉开后带着微凉醒神的香气。', ['edible', 'herb', 'mint', 'aromatic']),
  stdIng('ingredient.coffee_bean', '烘焙咖啡豆', 'tea_coffee', '茶饮花草与咖啡', '中深烘焙咖啡豆，煮后散发焦糖与坚果般的微苦醇香。', ['edible', 'coffee', 'coffee_bean', 'aromatic']),
  stdIng('ingredient.oolong_tea', '冻顶乌龙茶', 'tea_coffee', '茶饮花草与咖啡', '焙火清香的冻顶乌龙茶，茶汤金黄醇厚，回甘带微甜花香。', ['edible', 'tea', 'oolong_tea', 'herb', 'aromatic']),
  stdIng('ingredient.matcha', '宇治抹茶粉', 'tea_coffee', '茶饮花草与咖啡', '细腻翠绿的石磨抹茶粉，冲泡后茶香浓郁微苦回甘。', ['edible', 'tea', 'green_tea', 'matcha', 'herb', 'aromatic']),
  stdIng('ingredient.cocoa', '可可粉', 'tea_coffee', '茶饮花草与咖啡', '深褐醇香的纯可可粉，化在热奶里立刻散发浓郁巧克力暖香。', ['edible', 'cocoa', 'chocolate', 'aromatic', 'sweet']),
  stdIng('ingredient.rose_flower', '干玫瑰花', 'tea_coffee', '茶饮花草与咖啡', '整朵阴干的紫红重瓣玫瑰花，入水舒展后散发柔和花香。', ['edible', 'flower', 'herb', 'rose', 'floral', 'aromatic']),
  stdIng('ingredient.osmanthus', '干桂花', 'tea_coffee', '茶饮花草与咖啡', '金黄细碎的干桂花，自带蜂蜜般的甜润花韵，配茶或甜汤都绝佳。', ['edible', 'flower', 'herb', 'osmanthus', 'floral', 'aromatic', 'sweet']),

  // 2. 水果浆果（6）
  stdIng('ingredient.apple', '红富士苹果', 'fruit', '水果浆果', '脆甜多汁的红苹果，烤制或煮茶时会溢出焦糖果香。', ['edible', 'fruit', 'culinary_fruit', 'apple', 'sweet']),
  stdIng('ingredient.strawberry', '奶油草莓', 'fruit', '水果浆果', '饱满红润的甜草莓，果香浓郁微酸带甜。', ['edible', 'fruit', 'culinary_fruit', 'berry', 'strawberry', 'sweet']),
  stdIng('ingredient.lemon', '黄柠檬', 'fruit', '水果浆果', '酸爽清冽的黄柠檬，挤汁或切片入茶都很提神解腻。', ['edible', 'fruit', 'culinary_fruit', 'citrus', 'lemon', 'sour']),
  stdIng('ingredient.wildberry', '山野蓝莓', 'fruit', '水果浆果', '酸甜小巧的山野浆果，适合熬果酱或烤入甜点可丽饼。', ['edible', 'fruit', 'culinary_fruit', 'berry', 'wildberry', 'sweet']),
  stdIng('ingredient.banana', '香甜香蕉', 'fruit', '水果浆果', '软糯香甜的热带香蕉，煎烤后口感格外绵密。', ['edible', 'fruit', 'culinary_fruit', 'banana', 'sweet']),
  stdIng('ingredient.melon', '清甜瓜果', 'fruit', '水果浆果', '水润清凉的甜瓜果肉，入口甘甜多汁。', ['edible', 'fruit', 'culinary_fruit', 'melon', 'sweet']),
  stdIng('ingredient.orange', '甜橙', 'fruit', '水果浆果', '橙皮油亮多汁的甜橙，酸甜明亮的柑橘果香最适合配热红茶。', ['edible', 'fruit', 'culinary_fruit', 'citrus', 'orange', 'sweet']),
  stdIng('ingredient.peach', '水蜜桃', 'fruit', '水果浆果', '粉嫩饱满的水蜜桃，果肉软甜多汁，煮茶做甜点都清香诱人。', ['edible', 'fruit', 'culinary_fruit', 'peach', 'sweet']),
  stdIng('ingredient.pear', '秋月梨', 'fruit', '水果浆果', '皮薄脆甜的秋月雪梨，清润多汁，加冰糖慢炖最能润喉暖心。', ['edible', 'fruit', 'culinary_fruit', 'pear', 'sweet']),
  stdIng('ingredient.grape', '紫葡萄', 'fruit', '水果浆果', '颗颗饱满晶莹的紫葡萄，果皮微涩果肉清甜多汁。', ['edible', 'fruit', 'culinary_fruit', 'berry', 'grape', 'sweet']),
  stdIng('ingredient.mango', '熟芒果', 'fruit', '水果浆果', '金黄绵密的热带熟芒果，浓甜芬芳，做甜品或果茶都很出彩。', ['edible', 'fruit', 'culinary_fruit', 'mango', 'sweet']),
  stdIng('ingredient.cherry', '红樱桃', 'fruit', '水果浆果', '色泽红亮的小樱桃，脆甜微酸，点缀烘焙糕点格外精致。', ['edible', 'fruit', 'culinary_fruit', 'berry', 'cherry', 'sweet']),

  // 3. 蔬菜菌菇（11）
  stdIng('ingredient.seaweed', '海藻', 'vegetable', '蔬菜菌菇', '晒干的海藻海带，熬汤鲜美，搭配米饭和海鱼尤有海风气息。', ['edible', 'seafood', 'seaweed', 'vegetable', 'savory'], 2),
  stdIng('ingredient.mushroom', '白玉鲜菇', 'vegetable', '蔬菜菌菇', '洁白饱满的鲜蘑菇，煎烤或煲汤都会渗出温润菌鲜。', ['edible', 'mushroom', 'savory']),
  stdIng('ingredient.shiitake', '香菇', 'vegetable', '蔬菜菌菇', '伞盖厚实的香菇，加热后菌香浓醇扎实。', ['edible', 'mushroom', 'shiitake', 'savory']),
  stdIng('ingredient.matsutake', '松茸菇', 'vegetable', '蔬菜菌菇', '带着松林清气的珍贵菌菇，简单烤制就十分鲜美。', ['edible', 'mushroom', 'matsutake', 'savory']),
  stdIng('ingredient.enoki', '金针菇', 'vegetable', '蔬菜菌菇', '细嫩爽滑的金针菇，煮汤或铁板煎烤都很入味。', ['edible', 'mushroom', 'enoki', 'savory']),
  stdIng('ingredient.pumpkin', '贝贝南瓜', 'vegetable', '蔬菜菌菇', '粉糯甘甜的小南瓜，适合炖浓汤、煮粥或做派。', ['edible', 'vegetable', 'pumpkin']),
  stdIng('ingredient.carrot', '甜胡萝卜', 'vegetable', '蔬菜菌菇', '脆甜清香的胡萝卜，炖菜、炒饭或做胡萝卜蛋糕都很合适。', ['edible', 'vegetable', 'carrot']),
  stdIng('ingredient.greens', '时令青菜', 'vegetable', '蔬菜菌菇', '翠绿脆嫩的新鲜叶菜，快炒或滚汤都能保持清爽口感。', ['edible', 'vegetable', 'greens']),
  stdIng('ingredient.tomato', '熟番茄', 'vegetable', '蔬菜菌菇', '红润饱满的多汁番茄，微酸回甜，炒蛋或熬汤都很开胃。', ['edible', 'vegetable', 'tomato']),
  stdIng('ingredient.radish', '鲜甜白萝卜', 'vegetable', '蔬菜菌菇', '水灵清甜的白萝卜，久炖后汤汁格外温润。', ['edible', 'vegetable', 'radish']),
  stdIng('ingredient.pepper', '微辣甜椒', 'vegetable', '蔬菜菌菇', '红亮脆嫩的微辣甜椒，轻炒或配肉海鲜能激出暖意。', ['edible', 'vegetable', 'pepper', 'spicy']),
  stdIng('ingredient.potato', '黄心土豆', 'vegetable', '蔬菜菌菇', '淀粉绵密粉糯的黄心土豆，炖肉吸汁、香煎或熬浓汤都很扎实。', ['edible', 'vegetable', 'potato']),
  stdIng('ingredient.onion', '紫皮洋葱', 'vegetable', '蔬菜菌菇', '辛香微甜的紫皮洋葱，下锅煸炒立刻能激出诱人的家常焦香。', ['edible', 'vegetable', 'onion', 'aromatic']),
  stdIng('ingredient.garlic', '蒜瓣', 'vegetable', '蔬菜菌菇', '饱满辛香的白皮蒜瓣，拍碎爆香是各种热炒与海鲜的灵魂底味。', ['edible', 'vegetable', 'garlic', 'aromatic']),
  stdIng('ingredient.ginger', '嫩生姜', 'vegetable', '蔬菜菌菇', '脆嫩微辣的鲜生姜，能给鱼肉海鲜去腥，也是煮红糖姜茶的主角。', ['edible', 'vegetable', 'herb', 'ginger', 'aromatic', 'spicy']),
  stdIng('ingredient.scallion', '香葱', 'vegetable', '蔬菜菌菇', '翠绿清香的小香葱，切末撒进清汤、豆腐或热面里立刻提香。', ['edible', 'vegetable', 'scallion', 'herb', 'aromatic']),
  stdIng('ingredient.corn', '甜玉米', 'vegetable', '蔬菜菌菇', '颗粒饱满金黄的甜玉米，炖排骨汤或清炒都能带来清爽甘甜。', ['edible', 'vegetable', 'corn', 'sweet']),
  stdIng('ingredient.cucumber', '脆黄瓜', 'vegetable', '蔬菜菌菇', '带着小刺的嫩绿脆黄瓜，清鲜爽口，切片快炒或拌面都很解腻。', ['edible', 'vegetable', 'cucumber']),
  stdIng('ingredient.cabbage', '圆白菜', 'vegetable', '蔬菜菌菇', '叶片紧实脆甜的圆白菜，手撕旺火快炒或煮汤面都爽脆清甜。', ['edible', 'vegetable', 'cabbage']),
  stdIng('ingredient.eggplant', '紫长茄', 'vegetable', '蔬菜菌菇', '油亮软嫩的紫皮长茄，吸饱酱汁后格外软糯下饭。', ['edible', 'vegetable', 'eggplant']),
  stdIng('ingredient.broccoli', '西兰花', 'vegetable', '蔬菜菌菇', '花球紧致翠绿的西兰花，配蒜蓉快炒清脆爽口又营养。', ['edible', 'vegetable', 'broccoli']),
  stdIng('ingredient.sweet_potato', '蜜薯', 'vegetable', '蔬菜菌菇', '红皮黄心的绵软蜜薯，烤熟或煮粥都像流蜜一样香甜顶饱。', ['edible', 'vegetable', 'sweet_potato', 'sweet']),

  // 4. 海产肉类（13）
  stdIng('ingredient.sea_fish', '鲜海鲈鱼', 'meat_seafood', '海产肉类', '银鳞细嫩的海鲈鱼肉，无论香煎还是煲汤都鲜嫩少刺。', ['edible', 'seafood', 'fish', 'sea_fish', 'savory']),
  stdIng('ingredient.salmon', '肥美三文鱼', 'meat_seafood', '海产肉类', '橙红带油花的三文鱼排，煎烤或做奶油炖饭香气十足。', ['edible', 'seafood', 'fish', 'salmon', 'savory']),
  stdIng('ingredient.porgy', '海鲷鱼', 'meat_seafood', '海产肉类', '海边常见的新鲜鲷鱼，肉质紧实鲜甜。', ['edible', 'seafood', 'fish', 'porgy', 'savory']),
  stdIng('ingredient.trout', '海鳟鱼', 'meat_seafood', '海产肉类', '冷水海鳟鱼肉，细腻弹滑，适合盐烤或海鲜拼盘。', ['edible', 'seafood', 'fish', 'trout', 'savory']),
  stdIng('ingredient.shrimp', '海捕鲜虾', 'meat_seafood', '海产肉类', '晶莹弹牙的海捕大虾，配米饭、煮粥或快炒鲜味立现。', ['edible', 'seafood', 'shrimp', 'savory']),
  stdIng('ingredient.crab', '海蟹肉', 'meat_seafood', '海产肉类', '清甜饱满的海蟹肉，炒饭、滑蛋或煲汤都很出彩。', ['edible', 'seafood', 'crab', 'savory']),
  stdIng('ingredient.snail', '鲜海螺贝肉', 'meat_seafood', '海产肉类', '厚实脆弹的海螺贝肉，做烩饭或奶油浓汤的风味十足。', ['edible', 'seafood', 'snail', 'savory']),
  stdIng('ingredient.poultry', '嫩鸡腿肉', 'meat_seafood', '海产肉类', '去骨切块的鲜嫩鸡腿肉，炖汤、焖饭或配香料都多汁不柴。', ['edible', 'meat', 'poultry', 'bird_drumstick', 'savory']),
  stdIng('ingredient.prime_poultry', '精选鸭腿肉', 'meat_seafood', '海产肉类', '油脂丰润的精选鸭腿，慢煎或焖煮香气浓郁。', ['edible', 'meat', 'poultry', 'bird_thigh', 'savory']),
  stdIng('ingredient.whole_bird', '农家整鸡', 'meat_seafood', '海产肉类', '肉质紧实的农家鲜整鸡，适合做特级炖汤与丰盛焖饭。', ['edible', 'meat', 'poultry', 'whole_bird', 'savory']),
  stdIng('ingredient.meat', '鲜五花肉', 'meat_seafood', '海产肉类', '肥瘦相间的家常鲜肉，盐烤、咖喱或配蔬菜都不错。', ['edible', 'meat', 'raw_meat', 'savory']),
  stdIng('ingredient.prime_meat', '精选牛肉', 'meat_seafood', '海产肉类', '纹理细密的精选牛排肉，适合煎烤、红烩与牛肉盖饭。', ['edible', 'meat', 'prime_meat', 'savory']),
  stdIng('ingredient.gourmet_meat', '特级雪花牛肉', 'meat_seafood', '海产肉类', '大理石雪花纹的特级牛肉，只需海盐或香料就能激出丰沛肉汁。', ['edible', 'meat', 'gourmet_meat', 'savory']),
  stdIng('ingredient.dried_fish', '鱼干', 'meat_seafood', '海产肉类', '海风晒干的小海鱼，直接配饭或烤热后咸香十足。', ['edible', 'seafood', 'fish', 'savory'], 2),
  stdIng('ingredient.pork_rib', '鲜猪排骨', 'meat_seafood', '海产肉类', '带骨带肉的鲜猪肋排，配白萝卜或玉米慢炖能熬出奶白浓汤。', ['edible', 'meat', 'raw_meat', 'pork_rib', 'savory']),
  stdIng('ingredient.lamb', '鲜羊肉', 'meat_seafood', '海产肉类', '纹理细嫩的鲜羊肉，搭配暖香辛料或白萝卜慢煮驱寒又温补。', ['edible', 'meat', 'raw_meat', 'lamb', 'savory']),
  stdIng('ingredient.bacon', '烟熏培根', 'meat_seafood', '海产肉类', '咸香带烟熏气息的培根片，煎出油脂后配意面或滑蛋格外诱人。', ['edible', 'meat', 'raw_meat', 'bacon', 'savory']),
  stdIng('ingredient.squid', '鲜鱿鱼', 'meat_seafood', '海产肉类', '晶莹弹牙的海捕鲜鱿鱼，快炒、烧烤或煮海鲜面都很鲜脆。', ['edible', 'seafood', 'squid', 'savory']),
  stdIng('ingredient.scallop', '鲜扇贝柱', 'meat_seafood', '海产肉类', '洁白肥厚的鲜扇贝柱，只需简单煎烤或滚汤便甘甜多汁。', ['edible', 'seafood', 'scallop', 'savory']),
  stdIng('ingredient.clam', '花蛤', 'meat_seafood', '海产肉类', '吐净海沙的鲜活花蛤，入热汤立刻开口，鲜甜汁水满锅飘香。', ['edible', 'seafood', 'clam', 'savory']),
  stdIng('ingredient.tofu', '嫩豆腐', 'meat_seafood', '海产肉类', '细白水嫩的家常豆腐，炖鱼汤、煮海带汤或家常红烧都吸味嫩滑。', ['edible', 'tofu', 'soy', 'savory']),

  // 5. 主食乳蛋（6）
  stdIng('ingredient.rice', '珍珠大米', 'staple_dairy', '主食乳蛋', '圆润晶亮的优质大米，煮粥、炒饭、烩饭与饭团都靠它。', ['edible', 'grain', 'rice', 'staple']),
  stdIng('ingredient.wheat_flour', '烘焙面粉', 'staple_dairy', '主食乳蛋', '细腻洁白的中高筋面粉，做面包、可丽饼、派皮与煎鱼裹粉都少不了。', ['edible', 'grain', 'wheat', 'flour']),
  stdIng('ingredient.milk', '鲜牛奶', 'staple_dairy', '主食乳蛋', '香醇顺滑的牧场鲜牛奶，可直接温热，也能煮奶茶、拿铁与浓汤。', ['edible', 'milk', 'dairy', 'liquid']),
  stdIng('ingredient.butter', '淡味黄油', 'staple_dairy', '主食乳蛋', '奶香醇厚的淡味黄油，煎烤增香、做浓汤与烘焙点心的灵魂油脂。', ['edible', 'butter', 'dairy', 'fat']),
  stdIng('ingredient.egg', '农家鲜蛋', 'staple_dairy', '主食乳蛋', '蛋黄饱满的鲜鸡蛋，煎蛋卷、炒饭、布丁与可丽饼的必备材料。', ['edible', 'egg', 'staple']),
  stdIng('ingredient.nut', '香脆坚果', 'staple_dairy', '主食乳蛋', '烘香的核桃杏仁混拼坚果，干炒脆香，也能烤进坚果蛋糕里。', ['edible', 'nut', 'seasoning']),
  stdIng('ingredient.noodles', '手擀面条', 'staple_dairy', '主食乳蛋', '劲道顺滑的手擀细面，煮清汤面、番茄蛋面或海鲜汤面都极暖胃。', ['edible', 'grain', 'noodles', 'staple']),
  stdIng('ingredient.pasta', '意大利面', 'staple_dairy', '主食乳蛋', '硬质小麦制成的金黄意面，适合配番茄肉酱或奶油培根芝士。', ['edible', 'grain', 'pasta', 'staple']),
  stdIng('ingredient.oats', '燕麦片', 'staple_dairy', '主食乳蛋', '谷香朴实的压片燕麦，配牛奶或红豆慢煮成浓稠甜粥很养胃。', ['edible', 'grain', 'oats', 'staple']),
  stdIng('ingredient.red_bean', '红豆', 'staple_dairy', '主食乳蛋', '颗粒饱满的相思红豆，熬软后沙甜绵密，和燕麦牛奶十分相配。', ['edible', 'grain', 'red_bean', 'bean', 'sweet']),
  stdIng('ingredient.cheese', '切达奶酪', 'staple_dairy', '主食乳蛋', '咸香浓郁的切达干酪，融在热意面或焗菜里能拉出香浓奶丝。', ['edible', 'dairy', 'cheese', 'savory']),
  stdIng('ingredient.cream', '淡奶油', 'staple_dairy', '主食乳蛋', '丝滑醇厚的动物淡奶油，煮浓汤、拌意面或点缀热可可都很顺滑。', ['edible', 'dairy', 'cream', 'sweet']),
  stdIng('ingredient.yogurt', '原味酸奶', 'staple_dairy', '主食乳蛋', '微酸醇滑的浓稠酸奶，清爽解腻，配水果和燕麦风味极佳。', ['edible', 'dairy', 'yogurt', 'sweet']),

  // 6. 调味糖蜜（4）
  stdIng('ingredient.honey', '槐花蜂蜜', 'seasoning', '调味糖蜜', '清亮香甜的槐花蜂蜜，淋水果、烤肉上釉或调入茶奶咖啡都很融洽。', ['edible', 'honey', 'sweet', 'seasoning']),
  stdIng('ingredient.sugar', '细砂糖', 'seasoning', '调味糖蜜', '洁白细腻的烘焙白砂糖，做甜点蛋糕或调配饮品恰到好处。', ['edible', 'sugar', 'sweet', 'seasoning']),
  stdIng('ingredient.salt', '海盐', 'seasoning', '调味糖蜜', '日晒粗磨的海边海盐，盐烤鱼肉或熬汤提鲜的百搭基础。', ['edible', 'salt', 'savory', 'seasoning']),
  stdIng('ingredient.spice', '暖香辛料', 'seasoning', '调味糖蜜', '姜黄与胡椒调和的暖香复合香料，炒饭、咖喱与香煎肉类必备。', ['edible', 'spice', 'savory', 'aromatic', 'seasoning']),
  stdIng('ingredient.soy_sauce', '生抽酱油', 'seasoning', '调味糖蜜', '豉香鲜亮的酿造生抽，是家常红烧、炒青菜与阳春汤面的点睛提鲜料。', ['edible', 'soy_sauce', 'savory', 'seasoning']),
  stdIng('ingredient.vinegar', '米醋', 'seasoning', '调味糖蜜', '清香柔和的酿造米醋，寥寥几滴就能给炒菜和热汤解腻开胃。', ['edible', 'vinegar', 'sour', 'seasoning']),
  stdIng('ingredient.cooking_oil', '植物食用油', 'seasoning', '调味糖蜜', '清亮耐高温的食用植物油，热锅爆香蒜葱、家常快炒的必备底油。', ['edible', 'cooking_oil', 'fat', 'seasoning']),
  stdIng('ingredient.black_pepper', '黑胡椒碎', 'seasoning', '调味糖蜜', '现磨的粗粒黑胡椒，辛香微辣，撒在牛排、奶油意面或浓汤上最提味。', ['edible', 'black_pepper', 'spice', 'savory', 'aromatic', 'seasoning']),
  stdIng('ingredient.sesame', '白芝麻', 'seasoning', '调味糖蜜', '烘得微黄的白芝麻仁，撒在面条、米饭或点心上立刻飘出坚果香气。', ['edible', 'sesame', 'aromatic', 'seasoning']),
  stdIng('ingredient.brown_sugar', '红糖', 'seasoning', '调味糖蜜', '带着甘蔗焦糖醇香的古法红糖，配嫩生姜煮茶最能暖身舒心。', ['edible', 'brown_sugar', 'sugar', 'sweet', 'seasoning']),
  stdIng('ingredient.cinnamon', '肉桂粉', 'seasoning', '调味糖蜜', '温暖甘甜的木质香料肉桂粉，适合撒进苹果派、热可可与肉桂茶里。', ['edible', 'cinnamon', 'aromatic', 'sweet', 'seasoning']),
]);

const STANDARD_INGREDIENT_MAP = new Map(STANDARD_INGREDIENTS.map(i => [i.defId, Object.freeze({ ...i })]));

const STANDARD_INGREDIENT_DEFS = STANDARD_INGREDIENTS.map(ing => ({
  defId: ing.defId,
  category: 'ingredient',
  defaultName: ing.name,
  fixed: false,
  salienceTier: ing.salienceTier,
  traits: ['consumable'],
  consumable: { kind: 'ingredient', stackable: true },
  defaultTags: [...ing.defaultTags],
}));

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

  // Seaside facilities (legacy defs retained + new pan/pot defs)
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
    defId: 'fixture.cookware.pan',
    category: 'fixture',
    defaultName: '炒锅 / 煎烤灶台',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'cookware_pan', defaultCapacity: 1, affordances: ['cook', 'discard'] },
    defaultTags: ['furniture', 'cookware', 'non_cookable'],
  },
  {
    defId: 'fixture.cookware.pot',
    category: 'fixture',
    defaultName: '水锅 / 煮茶壶',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'cookware_pot', defaultCapacity: 1, affordances: ['brew', 'discard'] },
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
  {
    defId: 'fixture.bulletin.town',
    category: 'fixture',
    defaultName: '小镇公告栏',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'bulletin', defaultCapacity: 12, affordances: [], systemOnly: true },
    defaultTags: ['furniture', 'bulletin', 'non_cookable'],
  },
  {
    defId: 'fixture.lamp.lighthouse',
    category: 'fixture',
    defaultName: '灯塔长明灯',
    fixed: true,
    salienceTier: 1,
    traits: ['fixture'],
    fixture: { template: 'lamp', defaultCapacity: 1, affordances: [], systemOnly: true, defaultState: { lit: true } },
    defaultTags: ['furniture', 'lamp', 'non_cookable'],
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

  // Standard Ingredients (90 everyday ingredients)
  ...STANDARD_INGREDIENT_DEFS,

  // Legacy & 14-M4 Seaside Cooking Synthesis outputs
  dishDef('dish.hot_mint_tea', '热薄荷茶', 'water', 1),
  dishDef('dish.hot_green_tea', '热绿茶', 'water', 1),
  dishDef('dish.hot_black_tea', '醇香红茶', 'water', 1),
  dishDef('dish.hot_jasmine_tea', '茉莉花茶', 'water', 1),
  dishDef('dish.hot_chamomile_tea', '洋甘菊花茶', 'water', 1),
  dishDef('dish.lemon_black_tea', '柠檬红茶', 'water', 1),
  dishDef('dish.lemon_green_tea', '柠檬绿茶', 'water', 1),
  dishDef('dish.honey_black_tea', '蜂蜜红茶', 'water', 1),
  dishDef('dish.black_milk_tea', '红茶鲜奶茶', 'water', 1),
  dishDef('dish.jasmine_milk_tea', '茉莉奶绿', 'water', 1),
  dishDef('dish.honey_warm_milk', '蜂蜜热牛奶', 'water', 1),
  dishDef('dish.black_coffee', '现煮黑咖啡', 'water', 1),
  dishDef('dish.milk_latte', '鲜奶拿铁', 'water', 1),
  dishDef('dish.honey_latte', '蜂蜜拿铁', 'water', 1),
  dishDef('dish.seafood_porridge', '暖胃海鲜粥', 'food', 1),
  dishDef('dish.meat_porridge', '暖心肉粥', 'food', 1),
  dishDef('dish.veggie_porridge', '清香时蔬米粥', 'food', 1),
  dishDef('dish.plain_rice_porridge', '原味白米粥', 'food', 1),
  dishDef('dish.mushroom_chicken_soup', '菌菇嫩鸡汤', 'water', 1),
  dishDef('dish.tomato_egg_soup', '番茄蛋花汤', 'water', 1),
  dishDef('dish.seaweed_fish_soup', '海带鲜鱼汤', 'water', 1),
  dishDef('dish.seafood_broth_soup', '鲜美海鲜汤', 'water', 1),
  dishDef('dish.meat_broth_soup', '浓香热肉汤', 'water', 1),
  dishDef('dish.veggie_broth_soup', '清甜时蔬鲜汤', 'water', 1),
  dishDef('dish.seafood_grilled_riceball', '海鲜烤饭团', 'food', 1),
  dishDef('dish.baked_apple', '香甜烤苹果', 'food', 1),
  dishDef('dish.tomato_scrambled_eggs', '番茄炒蛋', 'food', 1),
  dishDef('dish.seafood_egg_fried_rice', '海鲜蛋炒饭', 'food', 1),
  dishDef('dish.pan_seared_sea_bass', '香煎海鲈鱼', 'food', 1),
  dishDef('dish.creamy_pumpkin_soup', '奶油南瓜浓汤', 'food', 1),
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

  // 113 Lifestyle BotW dish outputs
  dishDef('dish.fruitcake', '水果蛋糕', 'food', 1),
  dishDef('dish.seafood_paella', '海鲜西班牙烩饭', 'food', 1),
  dishDef('dish.creamy_heart_soup', '奶油暖心浓汤', 'food', 1),
  dishDef('dish.clam_chowder', '奶油蛤蜊浓汤', 'food', 1),
  dishDef('dish.pumpkin_stew', '奶油南瓜炖菜', 'food', 1),
  dishDef('dish.gourmet_meat_stew', '特级奶油炖肉', 'food', 1),
  dishDef('dish.prime_meat_stew', '精选奶油炖肉', 'food', 1),
  dishDef('dish.meat_stew', '奶油炖肉', 'food', 1),
  dishDef('dish.gourmet_meat_curry', '特级牛肉咖喱饭', 'food', 1),
  dishDef('dish.gourmet_poultry_curry', '特级嫩鸡咖喱饭', 'food', 1),
  dishDef('dish.prime_meat_curry', '精选牛肉咖喱饭', 'food', 1),
  dishDef('dish.prime_poultry_curry', '精选禽肉咖喱饭', 'food', 1),
  dishDef('dish.meat_curry', '家常鲜肉咖喱饭', 'food', 1),
  dishDef('dish.poultry_curry', '嫩鸡咖喱饭', 'food', 1),
  dishDef('dish.seafood_curry', '海鲜咖喱饭', 'food', 1),
  dishDef('dish.vegetable_curry', '时蔬咖喱饭', 'food', 1),
  dishDef('dish.pumpkin_pie', '香甜南瓜派', 'food', 1),
  dishDef('dish.carrot_cake', '胡萝卜蛋糕', 'food', 1),
  dishDef('dish.wildberry_crepe', '野莓可丽饼', 'food', 1),
  dishDef('dish.honey_crepe', '蜂蜜可丽饼', 'food', 1),
  dishDef('dish.plain_crepe', '原味可丽饼', 'food', 1),
  dishDef('dish.apple_pie', '苹果派', 'food', 1),
  dishDef('dish.nutcake', '香脆坚果蛋糕', 'food', 1),
  dishDef('dish.egg_tart', '酥皮蛋挞', 'food', 1),
  dishDef('dish.egg_pudding', '焦糖鸡蛋布丁', 'food', 1),
  dishDef('dish.fried_bananas', '脆炸香甜香蕉', 'food', 1),
  dishDef('dish.fruit_pie', '果香酥派', 'food', 1),
  dishDef('dish.meat_pie', '香酥肉馅派', 'food', 1),
  dishDef('dish.fish_pie', '海鲜奶油派', 'food', 1),
  dishDef('dish.salmon_meuniere', '黄油香煎三文鱼', 'food', 1),
  dishDef('dish.salmon_risotto', '三文鱼奶油烩饭', 'food', 1),
  dishDef('dish.crab_risotto', '蟹肉奶油烩饭', 'food', 1),
  dishDef('dish.vegetable_risotto', '时蔬奶油烩饭', 'food', 1),
  dishDef('dish.mushroom_risotto', '菌菇奶油烩饭', 'food', 1),
  dishDef('dish.cream_of_mushroom_soup', '奶油蘑菇浓汤', 'food', 1),
  dishDef('dish.veggie_cream_soup', '奶油时蔬浓汤', 'food', 1),
  dishDef('dish.creamy_meat_soup', '奶油鲜肉浓汤', 'food', 1),
  dishDef('dish.creamy_seafood_soup', '奶油海鲜浓汤', 'food', 1),
  dishDef('dish.cream_of_vegetable_soup', '奶油蔬菜汤', 'food', 1),
  dishDef('dish.carrot_stew', '奶油胡萝卜炖菜', 'food', 1),
  dishDef('dish.mushroom_omelet', '鲜菇煎蛋卷', 'food', 1),
  dishDef('dish.crab_omelet_with_rice', '蟹肉滑蛋盖饭', 'food', 1),
  dishDef('dish.gourmet_poultry_pilaf', '特级鲜鸡焖饭', 'food', 1),
  dishDef('dish.prime_poultry_pilaf', '精选禽肉焖饭', 'food', 1),
  dishDef('dish.poultry_pilaf', '黄油鸡肉焖饭', 'food', 1),
  dishDef('dish.vegetable_omelet', '时蔬煎蛋卷', 'food', 1),
  dishDef('dish.porgy_meuniere', '黄油香煎海鲷鱼', 'food', 1),
  dishDef('dish.seafood_meuniere', '黄油香煎海鲜', 'food', 1),
  dishDef('dish.seafood_fried_rice', '海鲜炒饭', 'food', 1),
  dishDef('dish.curry_pilaf', '香料黄油焖饭', 'food', 1),
  dishDef('dish.gourmet_meat_and_rice_bowl', '特级照烧牛肉饭', 'food', 1),
  dishDef('dish.prime_meat_and_rice_bowl', '精选牛肉盖饭', 'food', 1),
  dishDef('dish.meat_and_rice_bowl', '家常鲜肉盖饭', 'food', 1),
  dishDef('dish.fried_egg_and_rice', '金黄蛋炒饭', 'food', 1),
  dishDef('dish.meaty_rice_balls', '鲜肉饭团', 'food', 1),
  dishDef('dish.seafood_rice_balls', '海鲜饭团', 'food', 1),
  dishDef('dish.mushroom_rice_balls', '菌菇饭团', 'food', 1),
  dishDef('dish.veggie_rice_balls', '时蔬饭团', 'food', 1),
  dishDef('dish.hot_buttered_apple', '黄油烤苹果', 'food', 1),
  dishDef('dish.meat_stuffed_pumpkin', '鲜肉酿南瓜', 'food', 1),
  dishDef('dish.glazed_meat', '蜜汁烤肉', 'food', 1),
  dishDef('dish.glazed_seafood', '蜜汁海鲜', 'food', 1),
  dishDef('dish.glazed_mushrooms', '蜜汁烤菌菇', 'food', 1),
  dishDef('dish.glazed_veggies', '蜜汁嫩时蔬', 'food', 1),
  dishDef('dish.curry_rice', '暖香咖喱饭', 'food', 1),
  dishDef('dish.honeyed_apple', '蜂蜜烤苹果', 'food', 1),
  dishDef('dish.honeyed_fruits', '蜂蜜渍水果', 'food', 1),
  dishDef('dish.gourmet_spiced_meat_skewer', '特级香辛烤肉串', 'food', 1),
  dishDef('dish.prime_spiced_meat_skewer', '精选香辛烤肉串', 'food', 1),
  dishDef('dish.spiced_meat_skewer', '香辛烤肉串', 'food', 1),
  dishDef('dish.fragrant_mushroom_saute', '香料爆炒菌菇', 'food', 1),
  dishDef('dish.herb_saute', '蒜香时蔬小炒', 'food', 1),
  dishDef('dish.salt_grilled_gourmet_meat', '海盐煎特级牛排', 'food', 1),
  dishDef('dish.salt_grilled_prime_meat', '海盐煎精选牛排', 'food', 1),
  dishDef('dish.salt_grilled_meat', '海盐烤肉', 'food', 1),
  dishDef('dish.crab_stir_fry', '香辣炒海蟹', 'food', 1),
  dishDef('dish.salt_grilled_crab', '海盐烤蟹', 'food', 1),
  dishDef('dish.salt_grilled_fish', '盐烤鲜鱼', 'food', 1),
  dishDef('dish.wheat_bread', '麦香海盐面包', 'food', 1),
  dishDef('dish.salt_grilled_greens', '盐烤时蔬', 'food', 1),
  dishDef('dish.salt_grilled_mushrooms', '海盐烤菌菇', 'food', 1),
  dishDef('dish.copious_meat_skewers', '丰盛烤肉拼盘', 'food', 1),
  dishDef('dish.copious_fried_wild_greens', '丰盛时蔬拼盘', 'food', 1),
  dishDef('dish.copious_simmered_fruit', '丰盛炖水果拼盘', 'food', 1),
  dishDef('dish.copious_mushroom_skewers', '丰盛烤菌菇拼盘', 'food', 1),
  dishDef('dish.copious_fish_skewers', '丰盛烤鱼拼盘', 'food', 1),
  dishDef('dish.fried_wild_greens', '清炒时蔬', 'food', 1),
  dishDef('dish.gourmet_meat_and_seafood_fry', '特级海陆双拼炒', 'food', 1),
  dishDef('dish.prime_meat_and_seafood_fry', '精选海陆小炒', 'food', 1),
  dishDef('dish.meat_and_seafood_fry', '家常海陆小炒', 'food', 1),
  dishDef('dish.pepper_steak', '甜椒爆炒鲜肉', 'food', 1),
  dishDef('dish.pepper_seafood', '甜椒炒海鲜', 'food', 1),
  dishDef('dish.steamed_meat', '清蒸鲜肉', 'food', 1),
  dishDef('dish.steamed_fish', '清蒸鲜鱼', 'food', 1),
  dishDef('dish.steamed_mushrooms', '清蒸鲜菌菇', 'food', 1),
  dishDef('dish.steamed_fruit', '草叶蒸水果', 'food', 1),
  dishDef('dish.fish_and_mushroom_skewer', '鲜鱼菌菇烤串', 'food', 1),
  dishDef('dish.meat_and_mushroom_skewer', '鲜肉菌菇烤串', 'food', 1),
  dishDef('dish.fruit_and_mushroom_mix', '果香菌菇小炒', 'food', 1),
  dishDef('dish.meat_skewer', '香烤鲜肉串', 'food', 1),
  dishDef('dish.seafood_skewer', '鲜烤蟹贝串', 'food', 1),
  dishDef('dish.fish_skewer', '香烤鲜鱼串', 'food', 1),
  dishDef('dish.omelet', '金黄煎蛋卷', 'food', 1),
  dishDef('dish.mushroom_skewer', '香烤菌菇串', 'food', 1),
  dishDef('dish.warm_milk', '温热鲜奶', 'water', 1),
  dishDef('dish.sauteed_peppers', '香炒甜椒', 'food', 1),
  dishDef('dish.sauteed_nuts', '香炒坚果', 'food', 1),
  dishDef('dish.honey_candy', '蜂蜜糖', 'food', 1),

  // 25 Lifestyle everyday dishes & beverages for 90 standard ingredients
  dishDef('dish.brown_sugar_ginger_tea', '红糖姜茶', 'water', 1),
  dishDef('dish.hot_cocoa', '热可可', 'water', 1),
  dishDef('dish.mocha_latte', '摩卡拿铁', 'water', 1),
  dishDef('dish.matcha_latte', '宇治抹茶拿铁', 'water', 1),
  dishDef('dish.hot_oolong_tea', '醇香乌龙茶', 'water', 1),
  dishDef('dish.oolong_milk_tea', '乌龙鲜奶茶', 'water', 1),
  dishDef('dish.peach_oolong_tea', '蜜桃乌龙茶', 'water', 1),
  dishDef('dish.rose_tea', '玫瑰花茶', 'water', 1),
  dishDef('dish.osmanthus_black_tea', '桂花红茶', 'water', 1),
  dishDef('dish.orange_black_tea', '橙香热红茶', 'water', 1),
  dishDef('dish.stewed_pear', '冰糖炖雪梨', 'water', 1),
  dishDef('dish.seaweed_tofu_soup', '海带豆腐汤', 'water', 1),
  dishDef('dish.fish_tofu_soup', '鲜鱼豆腐汤', 'water', 1),
  dishDef('dish.braised_tofu', '家常烧豆腐', 'food', 1),
  dishDef('dish.scallion_noodles', '阳春清汤面', 'food', 1),
  dishDef('dish.tomato_egg_noodles', '番茄鸡蛋面', 'food', 1),
  dishDef('dish.seafood_noodle_soup', '海鲜汤面', 'food', 1),
  dishDef('dish.creamy_bacon_pasta', '奶油培根芝士意面', 'food', 1),
  dishDef('dish.bolognese_pasta', '番茄肉酱意面', 'food', 1),
  dishDef('dish.beef_potato_stew', '土豆炖牛肉', 'food', 1),
  dishDef('dish.pork_rib_radish_soup', '排骨萝卜汤', 'water', 1),
  dishDef('dish.red_bean_oatmeal', '香甜红豆燕麦粥', 'food', 1),
  dishDef('dish.garlic_broccoli', '蒜蓉西兰花', 'food', 1),
  dishDef('dish.braised_eggplant', '红烧茄子', 'food', 1),
  dishDef('dish.onion_scrambled_eggs', '洋葱炒蛋', 'food', 1),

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

export function spawnPoolList(db) {
  return createCatalogRegistry(catalogPack(db)).spawnPoolList();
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
  'town-bulletin': 'fixture.bulletin.town',
  'square-lamp': 'fixture.lamp.lighthouse',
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
  cookware_pan: 'fixture.cookware.pan',
  cookware_pot: 'fixture.cookware.pot',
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

function expandTags(rawTags, groups, out) {
  if (!Array.isArray(rawTags) || Object.getPrototypeOf(rawTags) !== Array.prototype ||
      Reflect.ownKeys(rawTags).length !== rawTags.length + 1 || rawTags.length < 1 || rawTags.length > 8) {
    throw Error('INVALID_ARGUMENT');
  }
  for (const tag of rawTags) {
    if (typeof tag !== 'string' || !Object.hasOwn(groups, tag)) {
      throw Error('INVALID_ARGUMENT');
    }
    for (const expanded of groups[tag]) {
      if (!out.includes(expanded)) out.push(expanded);
    }
  }
  return out;
}

const SAFE_INGREDIENT_CATALOG = Object.freeze(
  STANDARD_INGREDIENTS.map(ing => Object.freeze({
    defId: ing.defId,
    name: ing.name,
    group: ing.group,
    groupLabel: ing.groupLabel,
    description: ing.description,
  }))
);

function resolveSeasideDefId(input) {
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

export const ENTITY_DEFAULTS = SEASIDE_ID_MAP;

export function isValidConsumableKind(kind) {
  return typeof kind === 'string' && VALID_CONSUMABLE_KINDS.has(kind);
}

export const VISUAL_FOCUS_VALUES = Object.freeze([
  'all', 'people', 'exits', 'facilities', 'sights',
  'books', 'food_and_drink', 'ingredients', 'vessels_and_tools', 'plants_and_decor',
]);

export const CONTAINER_CATEGORY_VALUES = Object.freeze([
  'books', 'food_and_drink', 'ingredients', 'vessels_and_tools', 'plants_and_decor',
]);

export const VISUAL_CATEGORY_LABELS = Object.freeze({
  books: '书籍',
  food_and_drink: '食物与饮水',
  ingredients: '烹饪食材',
  vessels_and_tools: '器皿与工具',
  plants_and_decor: '植物与摆件',
});

function visualCategory(cat, defId, template) {
  if (CONTAINER_CATEGORY_VALUES.includes(cat)) return cat;
  if (cat === 'book') return 'books';
  if (cat === 'food' || cat === 'water') return 'food_and_drink';
  if (cat === 'ingredient' || cat === 'material') return 'ingredients';
  if (cat === 'vessel' || cat === 'storage' || cat === 'panel' || cat === 'fixture') return 'vessels_and_tools';
  if (cat === 'plant' || cat === 'item' || cat === 'solid') return 'plants_and_decor';
  if (template === 'planter') return 'plants_and_decor';
  if (template && ['shelf', 'storage', 'vessel', 'panel', 'seat', 'bed', 'lamp', 'desk', 'cookware', 'cookware_pan', 'cookware_pot', 'noteboard', 'bulletin'].includes(template)) {
    return 'vessels_and_tools';
  }
  if (typeof defId === 'string') {
    if (defId.startsWith('book.')) return 'books';
    if (defId.startsWith('food.') || defId.startsWith('water.') || defId.startsWith('dish.')) return 'food_and_drink';
    if (defId.startsWith('ingredient.')) return 'ingredients';
    if (defId.startsWith('vessel.') || defId.startsWith('object.storage') || defId.startsWith('object.panel') || defId.startsWith('fixture.')) {
      return 'vessels_and_tools';
    }
  }
  return 'plants_and_decor';
}

// Maps are private to a single immutable manifest. Do not consult seaside aliases,
// food tags or definition prefixes when a custom world reuses one of its IDs.
const registries = new WeakMap();
let seasideRegistry;

export function packDefinition(raw, groups) {
  const fixture = raw.kind === 'fixture';
  // Native container behavior depends on the physical shape, not a pack's
  // arbitrary definition ID. In particular an empty vessel is still portable.
  const shape = fixture && ['storage', 'panel', 'vessel'].includes(raw.template) ? raw.template : null;
  const category = shape ?? raw.category ?? raw.consumable?.kind ?? (raw.kind === 'material' ? 'ingredient' : raw.kind);
  const tags = new Set(raw.tags);
  for (const tag of raw.tags) {
    if (Object.hasOwn(groups, tag)) for (const expanded of groups[tag]) tags.add(expanded);
  }
  return deepFreeze({
    ...raw, category, defaultName: raw.name, defaultTags: [...tags], fixed: fixture && shape !== 'vessel',
    traits: fixture ? ['fixture'] : raw.consumable ? ['consumable'] : raw.kind === 'book' ? ['readable'] : [],
    ...(fixture && { fixture: { template: raw.template, defaultCapacity: 1, affordances: raw.affordances } }),
  });
}

export function createCatalogRegistry(pack = null) {
  const custom = pack != null && pack.id !== 'preset.seaside';
  const cached = custom ? registries.get(pack) : seasideRegistry;
  if (cached) return cached;
  const catalog = custom ? pack.catalog : null;
  const groups = custom ? catalog.tagGroups ?? {} : CULINARY_TAG_GROUPS;
  const defs = custom ? new Map(catalog.defs.map(d => [d.defId, packDefinition(d, groups)])) : CATALOG;
  const byTemplate = new Map();
  const ingredients = [];
  if (custom) {
    for (const d of defs.values()) {
      if (d.fixture && !byTemplate.has(d.template)) byTemplate.set(d.template, d);
      if (d.kind === 'material' || d.consumable?.kind === 'ingredient') {
        ingredients.push({ defId: d.defId, name: d.name, group: d.category, groupLabel: d.category, description: '' });
      }
    }
  }
  const ingredientIds = custom ? new Set(ingredients.map(i => i.defId)) : STANDARD_INGREDIENT_MAP;
  const ingredientList = custom ? deepFreeze(ingredients) : SAFE_INGREDIENT_CATALOG;
  const templates = custom ? new Set(catalog.templates) : VALID_TEMPLATES;
  const templateList = custom ? deepFreeze(catalog.templates.filter(t => t !== 'bulletin').map(id => {
    const d = byTemplate.get(id);
    return { id, name: d?.name ?? id, defaultCapacity: 1, maxCapacity: 16,
      ...(d && { defId: d.defId, affordances: d.affordances }) };
  })) : FIXTURE_TEMPLATES;
  const spawnPool = custom ? pack.ecology?.spawnPool ?? FREEZE([]) : SPAWN_POOL;
  const overlay = FREEZE({
    hasDef: defId => defs.has(defId),
    getDef: defId => defs.get(defId) ?? null,
    resolveDefId(input) {
      if (!custom) return resolveSeasideDefId(input);
      const key = typeof input === 'string' ? input : input?.defId;
      if (defs.has(key)) return key;
      const template = typeof input === 'string' ? input : input?.template ?? input?.shape;
      if (byTemplate.has(template)) return byTemplate.get(template).defId;
      const kind = typeof input === 'string' ? input : input?.kind;
      return Object.hasOwn(KIND_MAP, kind) ? KIND_MAP[kind] : 'item.custom';
    },
    defaultTagsFor(defId) {
      const def = defs.get(defId);
      if (def) return [...def.defaultTags];
      if (!custom && typeof defId === 'string' && defId.startsWith('dish.')) return ['dish', 'prepared', 'non_cookable'];
      return ['item'];
    },
    salienceTierOf: defId => defs.get(defId)?.salienceTier ?? 3,
    visualCategoryOf: (defId, template = null) => visualCategory(defs.get(defId)?.category, custom ? null : defId, template),
    isValidFixtureTemplate: template => template !== 'bulletin' && templates.has(template),
    isSystemFixtureTemplate: template => template === 'bulletin' || templates.has(template),
    fixtureTemplatesList: () => templateList,
    ingredientCatalogList: () => ingredientList,
    isStandardIngredientDef: defId => ingredientIds.has(defId),
    expandCulinaryTags: tags => expandTags(tags, groups, custom ? [] : ['edible']),
    catalogList: () => [...defs.values()],
    spawnPoolList: () => spawnPool,
  });
  // Seaside definitions are already normalized and use historical resolution
  // and tag rules. The v1 overlay must never reinterpret them as v1 rows.
  const registry = pack?.seasideBase ? extendSeaside(overlay) : overlay;
  if (custom) registries.set(pack, registry);
  else seasideRegistry = registry;
  return registry;
}

function extendSeaside(extra) {
  const base = createCatalogRegistry();
  const templates = new Set(extra.fixtureTemplatesList().map(t => t.id));
  const fixtures = FREEZE([...base.fixtureTemplatesList(), ...extra.fixtureTemplatesList().filter(t => !base.isValidFixtureTemplate(t.id))]);
  const ingredients = FREEZE([...base.ingredientCatalogList(), ...extra.ingredientCatalogList()]);
  const lookup = (id, template) => extra.hasDef(id) || (templates.has(template) && !base.isValidFixtureTemplate(template)) ? extra : base;
  return FREEZE({
    ...base,
    hasDef: id => extra.hasDef(id) || base.hasDef(id),
    getDef: id => extra.getDef(id) ?? base.getDef(id),
    resolveDefId: v => lookup(v?.defId ?? v, v?.template ?? v).resolveDefId(v),
    defaultTagsFor: id => lookup(id).defaultTagsFor(id),
    salienceTierOf: id => lookup(id).salienceTierOf(id),
    visualCategoryOf: (id, template) => lookup(id).visualCategoryOf(id, template),
    isValidFixtureTemplate: t => base.isValidFixtureTemplate(t) || extra.isValidFixtureTemplate(t),
    isSystemFixtureTemplate: t => base.isSystemFixtureTemplate(t) || extra.isSystemFixtureTemplate(t),
    isStandardIngredientDef: id => base.isStandardIngredientDef(id) || extra.isStandardIngredientDef(id),
    fixtureTemplatesList: () => fixtures,
    ingredientCatalogList: () => ingredients,
    catalogList: () => [...base.catalogList(), ...extra.catalogList()],
  });
}

export const registryOf = db => createCatalogRegistry(catalogPack(db));
export function hasDef(defId, db) { return registryOf(db).hasDef(defId); }
export function getDef(defId, db) { return registryOf(db).getDef(defId); }
export function resolveDefId(input, db) { return registryOf(db).resolveDefId(input); }
export function defaultTagsFor(defId, db) { return registryOf(db).defaultTagsFor(defId); }
export function salienceTierOf(defId, db) { return inactiveDefinition(db, defId)?.salienceTier ?? registryOf(db).salienceTierOf(defId); }
export function visualCategoryOf(defId, template = null, db) {
  const old = inactiveDefinition(db, defId);
  return old ? visualCategory(old.category, null, template) : registryOf(db).visualCategoryOf(defId, template);
}
export function isValidFixtureTemplate(template, db) { return registryOf(db).isValidFixtureTemplate(template); }
export function isSystemFixtureTemplate(template, db) { return registryOf(db).isSystemFixtureTemplate(template); }
export function fixtureTemplatesList(db) { return registryOf(db).fixtureTemplatesList(); }
export function ingredientCatalogList(db) { return registryOf(db).ingredientCatalogList(); }
export function isStandardIngredientDef(defId, db) { return registryOf(db).isStandardIngredientDef(defId); }
export function expandCulinaryTags(tags, db) { return registryOf(db).expandCulinaryTags(tags); }
export function catalogList(db) { return registryOf(db).catalogList(); }
