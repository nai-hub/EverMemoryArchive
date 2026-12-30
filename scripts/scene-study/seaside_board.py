"""R19-05: print-only seaside preset proof. Never writes to the game atlas."""
from functools import lru_cache
from math import sin
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps


INK, TEAL, MUTED = '#183b48', '#116863', '#506568'
PAPER, LINE, GOLD = '#fff9e9', '#c8cbb9', '#f4bc66'
W, H = 736, 504
MARGIN, GAP = 64, 32
WIDTH = 2 * MARGIN + 3 * W + 2 * GAP

# Caption order is also the index order. Only stable IDs select a sprite.
PLATES = [
    ('study', '临窗书桌与公共书架'), ('bedroom', '三张单人床与暖光台灯'),
    ('kitchen', '朝海的窗、木柜与灶台'), ('terrace', '长椅旁的薄荷盆栽'),
    ('beach', '潮线与浅粉色扇贝壳'), ('square', '留言板、公告栏与长明灯'),
]
LABELS = {
    'study-desk':'临窗书桌', 'study-shelf':'公共书架', 'pool':'《潮池手记》',
    'glass':'一壶凉水', 'bread':'奶油面包', 'bedside-lamp':'暖光台灯',
    'attic-bed-1':'单人床 · 靠窗', 'attic-bed-2':'单人床 · 中铺', 'attic-bed-3':'单人床 · 里侧',
    'casement':'朝海的窗', 'cupboard':'木柜', 'kitchen-stove':'海盐小灶台',
    'tea-kettle':'陶土茶壶', 'jug':'玻璃水壶', 'cup-blue':'蓝杯 · 柜内',
    'cup-white':'白杯', 'rice':'蟹肉饭团', 'apple':'一筐苹果', 'water':'饮水桶',
    'terrace-bench':'露台长椅', 'plant':'薄荷盆栽', 'sea':'海面', 'shell':'浅粉色扇贝壳',
    'square-board':'灯塔公告留言板', 'town-bulletin':'小镇公告栏',
    'square-lamp':'灯塔长明灯', 'wind':'《灯塔守夜人》',
}
CRAFT = {'cookbook':'海边小厨实用食谱', 'dried-fish':'鱼干', 'seaweed':'海藻'}


@lru_cache(None)
def _font(size, bold=False):
    root = Path('/usr/share/fonts/opentype/noto')
    path = root / 'NotoSansCJK-Bold.ttc'
    if not bold or not path.exists():
        path = root / 'NotoSansCJK-Regular.ttc'
    return ImageFont.truetype(str(path), size, index=2)


def _fit(image, width, height):
    # Remove transparent sheet padding before positioning the feet.
    visible = image.getbbox()
    if not visible:
        raise ValueError('empty seaside sprite')
    return ImageOps.contain(image.crop(visible), (width, height), Image.Resampling.NEAREST)


def _ground(texture):
    tile = texture.resize((256, 256), Image.Resampling.NEAREST)
    layer = Image.new('RGBA', (W, H), '#93bfad')
    for y in range(0, H, 256):
        for x in range(0, W, 256):
            layer.alpha_composite(tile, (x, y))
    return layer


def _shore(scene, sea, start, slope):
    """A stepped wet margin and two broken foam lines follow the sand."""
    edge = [(round(start + slope*y + 21*sin(y/65) + 5*sin(y/17)), y) for y in range(0, H+4, 4)]
    mask = Image.new('L', scene.size)
    ImageDraw.Draw(mask).polygon(edge + [(W, H), (W, 0)], 255)
    scene.paste(_ground(sea), mask=mask)
    foam = Image.new('RGBA', scene.size)
    d = ImageDraw.Draw(foam)
    d.line([(x-6, y) for x, y in edge], (135, 89, 60, 68), 14)
    d.line(edge, (255, 255, 229, 222), 6)
    for x, y in edge:
        if (y//16) % 5 in (0, 1, 3):
            d.rectangle((x+13, y, x+20, y+3), (255, 255, 246, 150))
    scene.alpha_composite(foam)


def _plate(place, art, manifest):
    assets = manifest['assets']
    base = art[manifest['places'][place]['art']]
    scene = _ground(art['grass'])
    left, top, width, height = 0, 0, W, H

    def put(key, x, y, w, h, shadow=True):
        # Fractions refer to the actual fitted room, not its transparent margins.
        sprite = _fit(art[assets.get(key, key)], round(w*width), round(h*height))
        cx, foot = left + round(x*width), top + round(y*height)
        if shadow:
            shade = Image.new('RGBA', scene.size)
            radius = max(3, sprite.width//2)
            depth = max(2, min(14, sprite.height//12))
            ImageDraw.Draw(shade).ellipse((cx-radius, foot-depth, cx+radius, foot+depth), (37, 26, 42, 63))
            scene.alpha_composite(shade)
        scene.alpha_composite(sprite, (cx-sprite.width//2, foot-sprite.height))

    if place in ('square', 'beach'):
        scene = _ground(base)
        if place == 'square':
            _shore(scene, art['sea'], 540, .48)
            put('tower', .756, .56, .235, .54)
            put('elm', .10, .50, .33, .56)
            put('square-board', .27, .62, .24, .33)
            put('town-bulletin', .508, .62, .207, .32)
            put('square-lamp', .86, .81, .14, .34)
            put('rose', .08, .94, .23, .28)
            put('bench', .44, .93, .275, .24)
            put('wind', .44, .85, .067, .088, False)
        else:
            _shore(scene, art['sea'], 310, .45)
            put('stone', .10, .26, .25, .23)
            put('boat', .81, .38, .26, .26)
            put('dock', .65, .83, .53, .35)
            put('shell', .36, .65, .066, .08)
            put('stone', .16, .97, .31, .23)
        return scene

    if place == 'terrace':
        _shore(scene, art['sea'], 148, .35)
    room = _fit(base, W-32, H-20)
    width, height = room.size
    left, top = (W-width)//2, (H-height)//2
    scene.alpha_composite(room, (left, top))
    if place == 'study':
        put('study-shelf', .22, .64, .23, .47)
        put('study-desk', .64, .70, .39, .31)
        put('pool', .57, .54, .08, .085, False)
        put('glass', .73, .52, .066, .11, False)
        put('bread', .655, .56, .083, .075, False)
    elif place == 'bedroom':
        for i, x in enumerate((.22, .50, .78), 1):
            put(f'attic-bed-{i}', x, .79, .23, .46)
        put('bedside-lamp', .36, .52, .076, .15)
    elif place == 'kitchen':
        put('casement', .50, .35, .24, .23, False)
        put('cupboard', .21, .62, .23, .45)
        put('kitchen-stove', .74, .65, .27, .30)
        put('tea-kettle', .73, .44, .10, .135, False)
        put('water', .14, .85, .11, .17)
        put('apple', .30, .84, .126, .135)
        put('desk', .60, .89, .375, .26)
        put('jug', .49, .72, .08, .14, False)
        put('cup-white', .59, .72, .05, .075, False)
        put('rice', .695, .72, .082, .09, False)
    else:
        put('terrace-bench', .46, .67, .42, .32)
        put('plant', .80, .74, .17, .26)
    return scene


def board(art, manifest, out):
    """Compose a standalone Chinese proof sheet, leaving every source image intact."""
    items = [(key, label, manifest['assets'][key]) for key, label in LABELS.items()]
    craft = manifest.get('craft', {})
    for key, label in CRAFT.items():
        sprite = craft.get(key, key) if isinstance(craft, dict) else key
        items.append((key, label, sprite))
    cols, row_height = 6, 144
    cell = (WIDTH-2*MARGIN)//cols
    index_top = 1552
    bottom = index_top + ((len(items)+cols-1)//cols)*row_height
    poster = Image.new('RGB', (WIDTH, bottom+124), PAPER)
    draw = ImageDraw.Draw(poster)

    def text(x, y, value, size, color=INK, bold=False, anchor='lm'):
        draw.text((x, y), value, color, font=_font(size, bold), anchor=anchor)

    draw.rectangle((0, 0, WIDTH, 161), INK)
    draw.rectangle((0, 158, WIDTH, 163), GOLD)
    stamp = _fit(art['tower'], 84, 120)
    poster.paste(stamp, (MARGIN+(84-stamp.width)//2, 140-stamp.height), stamp)
    text(172, 68, '海边小镇  /  六景图鉴', 56, PAPER, True)
    text(175, 123, '晴潮来信     ·     场景构图与物件索引', 25, '#bfe3d7')
    text(WIDTH-MARGIN, 62, '预设校样   /   非现网画面', 34, GOLD, True, 'rm')
    text(WIDTH-MARGIN, 116, f"{manifest['packId']}   ·   v{manifest['version']}", 24, PAPER, False, 'rm')

    for i, (key, caption) in enumerate(PLATES):
        x, y = MARGIN + (i%3)*(W+GAP), 204 + (i//3)*626
        scene = _plate(key, art, manifest)
        poster.paste(scene, (x, y), scene)
        draw.rectangle((x, y, x+W-1, y+H-1), outline=INK, width=3)
        draw.rectangle((x, y, x+62, y+49), INK)
        text(x+31, y+23, f'{i+1:02}', 25, GOLD, True, 'mm')
        text(x, y+H+39, manifest['places'][key]['name'], 34, INK, True)
        text(x+W, y+H+40, caption, 24, MUTED, False, 'rm')

    draw.line((MARGIN, 1440, WIDTH-MARGIN, 1440), TEAL, 3)
    text(MARGIN, 1497, '物件索引', 38, TEAL, True)
    text(MARGIN+202, 1500, '按稳定 ID 核对   /   柜内与手作另列，缩略图不等比', 24, MUTED)
    text(WIDTH-MARGIN, 1497, f'预设 {len(LABELS)} 项     ＋     手作补充 {len(CRAFT)} 项', 27, TEAL, True, 'rm')
    for i, (key, label, sprite) in enumerate(items):
        x, y = MARGIN+(i%cols)*cell, index_top+(i//cols)*row_height
        if key in CRAFT:
            draw.rectangle((x, y, x+cell-1, y+row_height-1), '#f5e8c8')
        draw.line((x, y, x+cell, y), LINE, 2)
        icon = _fit(art[sprite], 104, 108)
        poster.paste(icon, (x+60-icon.width//2, y+72-icon.height//2), icon)
        text(x+128, y+50, label, 25, INK, True)
        text(x+128, y+94, key, 21, MUTED)
    draw.line((MARGIN, bottom, WIDTH-MARGIN, bottom), TEAL, 3)
    text(MARGIN, bottom+55, '仅供离线审阅。摆放、远景及装饰为构图示意，不代表存档中的位置、可见范围或通行权限。', 24, MUTED)
    text(WIDTH-MARGIN, bottom+55, '晴潮来信   /   海滨美术校样', 24, TEAL, True, 'rm')
    out.mkdir(parents=True, exist_ok=True)
    poster.save(out / 'seaside-guide.png')
