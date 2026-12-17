"""Original seaside cabin sprites. Run with python3 -B scripts/cabin-lab/props.py.

All coordinates are native pixels, including both ends of a line or rectangle.
Place a sprite with (width / 2, height) at its anchor. Shadows stay on the item.
"""
from pathlib import Path

from PIL import Image, ImageDraw


DEST = Path(__file__).resolve().parent / 'game' / 'art' / 'props'
INK = '#503842'
# Lacquer, oiled wood, linen, brass and enamel in the same afternoon light.
PLUM, BARK, CEDAR, OAK = '#703e44', '#884537', '#ae6142', '#cb7747'
HONEY, CARAMEL, SUN, BUTTER = '#da9359', '#e9a767', '#f4bf7f', '#ffdda0'
CLAY, SAND, FLAX, MILK, WHITE = '#af795d', '#d6a87f', '#eed1a1', '#fff0ce', '#fffbea'
BRONZE, OCHRE, GOLD, LEMON = '#945038', '#be7735', '#f7b735', '#ffe484'
DEEP, PINE, TEAL, SEA, MINT = '#305461', '#326e71', '#438e89', '#69b8a5', '#aae1c2'
NAVY, DENIM, BLUE, SKY, ICE = '#3d536f', '#547c98', '#79aabc', '#acd8d8', '#ddf5e2'
WINE, RUSSET, CORAL, PEACH, PINK = '#933e42', '#c55748', '#eb8160', '#ffad7e', '#ffd5ae'


class Canvas:
    """Small hard-edged primitives with one-pixel strokes, no resampling."""

    def __init__(self, w, h):
        self.im = Image.new('RGBA', (w, h))
        self.pen = ImageDraw.Draw(self.im)
        self.w, self.h = w, h

    def rect(self, x, y, u, v, color, edge=None, r=0):
        if r:
            self.pen.rounded_rectangle((x, y, u, v), r, color, edge)
        else:
            self.pen.rectangle((x, y, u, v), color, edge)

    def oval(self, x, y, u, v, color, edge=INK):
        self.pen.ellipse((x, y, u, v), color, edge)

    def poly(self, color, *coords, edge=INK):
        self.pen.polygon(coords, color, edge)

    def line(self, color, *coords):
        self.pen.line(coords, color)

    def dot(self, color, *coords):
        self.pen.point(coords, color)

    def arc(self, color, box, start, end):
        self.pen.arc(box, start, end, color)

    def mark(self, x, y, colors, rows):
        for j, row in enumerate(rows):
            for i, ch in enumerate(row):
                if ch != '.':
                    self.pen.point((x+i, y+j), colors[ch])


def star(d, x, y, hi=LEMON, lo=GOLD):
    """A tiny embroidered star, anchored at the centre."""
    d.mark(x-3, y-3, {'o': hi, 'x': lo}, (
        '...o...', '...o...', 'oooooxx', '.oooxx.', '..oxx..', '.ox.xx.', '.x...x.'))


def screw(d, x, y):
    d.line(BARK, x-1, y, x+1, y)
    d.dot(LEMON, x, y-1)


def pull(d, x, y):
    # A shell-shaped brass drawer pull with a shadow on the wood beneath it.
    d.mark(x-5, y-2, {'a': INK, 'b': BRONZE, 'c': GOLD, 'd': LEMON}, (
        '...aaaaa...', '.aaddccca..', 'adcccccbbba', 'aabaaaaabaa', '..bbbbbbb..'))


def turned_leg(d, x, top, foot, front=True):
    """Lathe-turned beech leg, with a brass ferrule."""
    shade, mid, lit, glint = (CEDAR, HONEY, SUN, BUTTER) if front else (BARK, CEDAR, OAK, HONEY)
    d.poly(mid, x-4, top, x+4, top, x+4, top+4, x+3, top+6,
           x+3, foot-9, x+2, foot-6, x+2, foot-3, x-2, foot-3,
           x-2, foot-6, x-3, foot-9, x-3, top+6, x-4, top+4)
    d.line(shade, x+2, top+2, x+2, foot-9, x+1, foot-6, x+1, foot-3)
    d.line(lit, x-2, top+2, x-2, foot-9, x-1, foot-6, x-1, foot-3)
    d.rect(x-4, top+3, x+4, top+5, mid, INK, 1)
    d.line(lit, x-3, top+4, x-1, top+4)
    d.oval(x-4, top+5, x+4, top+11, shade)
    d.oval(x-3, top+6, x+1, top+9, mid, None)
    d.line(glint, x-2, top+7, x-1, top+7)
    d.line(shade, x-2, top+12, x+2, top+12)
    d.rect(x-3, foot-4, x+3, foot, shade, INK, 2)
    d.line(mid, x-2, foot-2, x+1, foot-2)
    d.line(glint, x-1, foot-3, x, foot-3)


def wood_top(d, rounded):
    """The near lip of the usable surface is at y=16 on both tables."""
    w = d.w - 1
    inset = 11 if rounded else 5
    # The thickness of the slab is visible below the surface.
    d.rect(0, 10, w, 20, CEDAR, INK, 5 if rounded else 3)
    d.line(OAK, 3, 17, w-4, 17)
    d.line(HONEY, 5, 18, w-7, 18)
    d.line(SUN, 8, 18, 25, 18)
    d.line(BARK, 5, 19, w-4, 19)
    if rounded:
        d.poly(HONEY, 0, 9, 1, 6, 4, 3, 7, 1, 12, 0, w-12, 0, w-7, 1,
               w-4, 3, w-1, 6, w, 9, w, 12, w-1, 13, w-4, 15, w-9, 16,
               9, 16, 4, 15, 1, 13, 0, 12)
        d.line(SUN, 1, 11, 2, 7, 5, 4, 9, 2, 14, 1, w-14, 1)
        d.line(BUTTER, 2, 12, 5, 14, 10, 15, 32, 15)
        d.line(CEDAR, w-1, 9, w-1, 12, w-5, 14)
        d.line(OAK, 76, 2, 81, 3, 94, 3)
        d.line(CARAMEL, 69, 3, 76, 4, 91, 4)
        d.line(OAK, 49, 13, 58, 13, 64, 12, 70, 12)
    else:
        d.poly(HONEY, 0, 11, 3, 2, 5, 0, w-5, 0, w-3, 2, w, 11,
               w, 14, w-2, 16, 2, 16, 0, 14)
        d.line(SUN, 1, 13, 4, 3, 6, 1, w-6, 1)
        d.line(BUTTER, 1, 14, 3, 15, 31, 15)
        d.line(CEDAR, w-4, 3, w-1, 12, w-1, 14)
    # Fine bands of long grain, including two swirls around small knots.
    d.line(CARAMEL, inset, 3, 34, 3, 37, 2, 53, 2)
    d.line(OAK, inset-2, 5, 19, 5, 23, 4, 31, 4, 34, 5, 60, 5)
    d.line(SUN, inset, 6, 20, 6)
    d.line(OAK, 68, 5, w-inset, 5)
    d.line(SUN, 74, 6, w-inset-4, 6)
    d.line(CARAMEL, 6, 8, 25, 8, 32, 7, 43, 7, 51, 8, 69, 8)
    d.line(OAK, 35, 8, 42, 8, 45, 9, 54, 9)
    d.line(OAK, 4, 10, 28, 10, 33, 9, 38, 9)
    d.line(SUN, 6, 11, 20, 11, 28, 11)
    d.line(OAK, 61, 10, w-40, 10, w-32, 9, w-23, 9, w-18, 10, w-4, 10)
    d.line(OAK, w-28, 11, w-25, 11)
    d.line(CARAMEL, w-37, 11, w-31, 12, w-22, 12, w-17, 11, w-7, 11)
    d.line(CARAMEL, 14, 13, 33, 13, 41, 12, 57, 12)
    d.line(SUN, 33, 15, w-inset, 15)
    d.line(BUTTER, w-38, 15, w-30, 15)
    for x in (inset, w-inset):
        d.line(SUN, x, 18, x+1, 18)


def desk(d):
    turned_leg(d, 15, 21, 47, False)
    d.rect(16, 24, 94, 31, BARK, INK)
    d.line(CEDAR, 18, 30, 89, 30)
    d.rect(88, 22, 126, 51, BARK, INK, 2)
    for x in (90, 123):
        d.rect(x-4, 48, x+4, 55, CEDAR, INK, 2)
        d.line(HONEY, x-2, 51, x-2, 53, x+1, 53)
        d.line(BARK, x+2, 51, x+2, 54)
    turned_leg(d, 9, 28, 55)
    # Curved corner braces around the knee space.
    for x, sign in ((13, 1), (86, -1)):
        d.poly(CEDAR, x, 28, x+sign*13, 28, x+sign*12, 32,
               x+sign*7, 33, x+sign*3, 36, x+sign, 40, x, 40)
        d.line(HONEY, x+sign, 37, x+sign*3, 34, x+sign*6, 32)
    d.rect(5, 20, 128, 30, CEDAR, INK, 1)
    d.rect(5, 22, 13, 30, HONEY, BARK)
    d.line(SUN, 6, 23, 6, 29, 11, 29)
    screw(d, 9, 26)
    d.rect(15, 21, 83, 30, HONEY, INK, 1)
    d.rect(17, 23, 81, 28, OAK, CEDAR, 1)
    d.line(SUN, 16, 22, 81, 22)
    d.line(HONEY, 19, 24, 70, 24)
    d.line(BARK, 17, 29, 82, 29)
    for x in (29, 69):
        pull(d, x, 26)
    d.oval(47, 23, 51, 27, GOLD, BARK)
    d.line(INK, 49, 25, 49, 27)
    d.dot(LEMON, 48, 24)
    d.rect(85, 20, 128, 50, CEDAR, INK, 1)
    for x in (86, 124):
        d.rect(x, 22, x+3, 48, OAK)
        d.line(HONEY, x, 22, x, 47)
        d.line(BARK, x+3, 23, x+3, 48)
        for y in (24, 46):
            d.dot(SUN, x+1, y)
    for y in (21, 30, 39):
        d.rect(90, y, 123, y+9, HONEY, INK, 1)
        d.line(SUN, 91, y+7, 91, y+1, 121, y+1)
        d.line(OAK, 94, y+4, 98, y+4, 100, y+3)
        d.line(OAK, 115, y+6, 120, y+6)
        d.line(CEDAR, 92, y+8, 122, y+8, 122, y+2)
        pull(d, 106, y+5)
    d.rect(84, 49, 129, 51, OAK, INK, 1)
    d.line(SUN, 86, 50, 104, 50)
    wood_top(d, False)


def table(d):
    for x in (20, 92):
        turned_leg(d, x, 19, 44, False)
    for x in (10, 102):
        turned_leg(d, x, 25, 53)
    d.poly(CEDAR, 6, 18, 106, 18, 106, 29, 98, 29, 95, 32, 92, 29,
           85, 27, 64, 27, 60, 29, 52, 29, 48, 27, 27, 27, 20, 29, 17, 32,
           14, 29, 6, 29)
    d.line(BARK, 7, 21, 105, 21)
    d.line(HONEY, 7, 23, 105, 23)
    d.line(OAK, 17, 22, 31, 22)
    d.line(OAK, 83, 24, 96, 24)
    d.line(OAK, 18, 29, 21, 27, 28, 25, 48, 25)
    d.line(OAK, 64, 25, 85, 25, 92, 27, 94, 29)
    for x in (10, 102):
        d.rect(x-4, 21, x+4, 28, OAK, BARK, 1)
        d.line(SUN, x-3, 26, x-3, 22, x+2, 22)
        screw(d, x, 25)
    # Golden shell inlay and two small curls.
    d.mark(47, 22, {'x': SUN, 'o': BUTTER, 'a': BARK}, (
        '.......aaaaa.......', '.....aaoxoxxaa.....', '.xx..aoxoxoxxa..xx.',
        'x..xx.axoxoxa.xx..x', '.......axxxa.......', '........ooo........'))
    wood_top(d, True)


def score(d):
    d.rect(29, 12, 72, 30, BARK, INK, 2)
    d.rect(31, 14, 70, 28, PLUM)
    d.poly(FLAX, 32, 10, 45, 10, 50, 12, 55, 10, 69, 10, 70, 27,
           55, 27, 51, 29, 46, 27, 31, 27)
    d.poly(MILK, 33, 9, 44, 8, 50, 10, 56, 8, 68, 9, 69, 25,
           56, 25, 51, 27, 45, 25, 32, 25)
    d.line(WHITE, 34, 10, 44, 9, 48, 10)
    d.line(SAND, 50, 10, 50, 26)
    d.line(FLAX, 51, 11, 51, 25, 54, 24)
    d.line(CLAY, 39, 11, 44, 11)
    d.line(RUSSET, 64, 25, 64, 30, 65, 29, 66, 30, 66, 25)
    for x in (35, 54):
        for y in (15, 21):
            for dy in (-1, 1, 3):
                d.line(FLAX, x, y+dy, x+11, y+dy)
            for dx, pitch in ((1, 1), (5, 0), (9, 1 if x == 35 else -1)):
                a, b = x+dx, y+pitch
                d.line(INK, a-1, b, a, b, a, b-2)
            d.line(PLUM, x+5, y-2, x+9, y-(1 if x == 35 else 3))
    d.rect(28, 29, 73, 31, CEDAR, INK, 1)
    d.line(SUN, 30, 30, 50, 30)


def piano(d):
    # Recessed kick panel, little wheels and a three-pedal brass lyre.
    d.rect(4, 9, 97, 76, BARK, INK, 2)
    d.rect(11, 50, 90, 73, CEDAR, PLUM, 1)
    d.rect(15, 53, 86, 71, BARK, OAK, 2)
    d.rect(16, 54, 85, 70, CEDAR, PLUM, 2)
    d.line(BARK, 17, 56, 84, 56, 84, 68)
    d.line(BARK, 17, 55, 84, 55)
    d.line(OAK, 20, 68, 26, 68, 28, 67, 40, 67)
    d.line(OAK, 61, 59, 77, 59)
    # A small fan inlay over the pedals, framed by polished walnut grain.
    d.line(OAK, 19, 59, 35, 59, 39, 60, 43, 60)
    d.line(OAK, 65, 66, 71, 66, 74, 65, 80, 65)
    d.line(BARK, 23, 64, 30, 64, 33, 63, 41, 63)
    d.line(BARK, 61, 62, 76, 62)
    d.mark(40, 60, {'s': SUN, 'h': HONEY, 'b': BARK}, (
        '.........bbbbb........', '.......bbhshshbb......', '.....bbhshshshshb.....',
        '..hh.bshshshshshb.hh..', '.h..h.bhhshshhhb.h..h.', '.....h.bhhshhhb.h.....',
        '......hhbssssbhh......', '.........hhhh.........'))
    d.line(HONEY, 16, 72, 65, 72)
    d.rect(4, 74, 97, 77, PLUM, INK, 1)
    d.poly(BARK, 36, 75, 41, 70, 60, 70, 65, 75, 65, 78, 36, 78)
    d.rect(41, 72, 60, 75, INK, r=1)
    for x, off in ((44, -2), (50, 0), (56, 2)):
        d.poly(OCHRE, x, 73, x+2, 73, x+off+3, 78, x+off+2, 79,
               x+off-1, 79, x+off-2, 78)
        d.line(GOLD, x+1, 74, x+off, 78, x+off+2, 78)
        d.line(LEMON, x+off, 77, x+off+1, 77)
    for x in (7, 94):
        d.rect(x-4, 50, x+4, 77, PLUM, INK, 1)
        d.rect(x-3, 54, x+2, 75, CEDAR)
        for dx, c in ((-2, HONEY), (0, BARK), (2, BARK)):
            d.line(c, x+dx, 61, x+dx, 71)
        d.oval(x-5, 52, x+5, 59, BARK)
        d.oval(x-4, 53, x+1, 57, CEDAR, None)
        d.line(SUN, x-3, 54, x-2, 54)
        for y in (59, 72):
            d.rect(x-5, y, x+5, y+2, BARK, INK, 1)
            d.line(HONEY, x-4, y+1, x, y+1)
        d.oval(x-3, 77, x+3, 81, OCHRE)
        d.dot(LEMON, x-1, 79)
        d.rect(x-6, 75, x+6, 79, CEDAR, INK, 2)
        d.line(HONEY, x-4, 76, x+1, 76)
        d.line(BARK, x-4, 78, x+5, 78)
    # Chestnut case, figured panels and matching floral marquetry.
    d.rect(3, 6, 98, 36, CEDAR, INK, 1)
    d.rect(5, 9, 96, 10, BARK)
    for x in (7, 74):
        d.rect(x, 11, x+20, 30, BARK, PLUM, 2)
        d.rect(x+1, 12, x+19, 29, CEDAR, OAK, 2)
        d.line(HONEY, x+1, 28, x+1, 14, x+3, 12, x+15, 12)
        d.line(BARK, x+4, 14, x+16, 14, x+17, 15, x+17, 26)
        d.mark(x+4, 16, {'o': HONEY, 'x': SUN, 'a': BARK}, (
            '......o......', '..oo..x..oo..', '...ox.x.xo...', '.a...oxo...a.',
            'oxx...x...xxo', 'o..xo.x.ox..o', '....ooxoo....', '.oo...x...oo.',
            '...ooxxxoo...', '......o......'))
    d.line(HONEY, 4, 11, 4, 31)
    d.line(BARK, 96, 10, 96, 32)
    d.rect(2, 32, 99, 37, BARK, INK, 1)
    d.line(OAK, 3, 33, 97, 33)
    d.line(HONEY, 4, 33, 22, 33)
    d.line(GOLD, 46, 35, 55, 35)
    d.dot(LEMON, 49, 34, 52, 34)
    # Quarter-view lid, bevel and two tiny hinges.
    d.rect(0, 4, 101, 9, BARK, INK, 1)
    d.line(CEDAR, 2, 7, 98, 7)
    d.poly(OAK, 0, 5, 4, 0, 97, 0, 101, 5, 100, 6, 1, 6)
    d.line(HONEY, 5, 1, 96, 1)
    d.line(CEDAR, 6, 3, 21, 3, 25, 2, 43, 2)
    d.line(CEDAR, 72, 4, 97, 4)
    d.line(SUN, 2, 5, 69, 5)
    for x in (11, 84):
        d.line(BRONZE, x, 7, x+5, 7)
        d.line(GOLD, x, 7, x+3, 7)
    score(d)
    # Four octaves. Each group of seven has two and three raised ebony keys.
    d.rect(0, 44, 101, 51, BARK, INK, 2)
    d.line(OAK, 2, 48, 98, 48)
    d.line(HONEY, 3, 48, 43, 48)
    d.line(SUN, 4, 48, 13, 48)
    d.line(OAK, 66, 49, 72, 49)
    d.line(CEDAR, 88, 49, 98, 49)
    d.rect(7, 37, 94, 47, INK)
    d.line(RUSSET, 9, 37, 92, 37)
    for i in range(28):
        x = 9+i*3
        d.rect(x, 38, x+2, 45, MILK)
        d.line(FLAX, x, 38, x+2, 38)
        d.line(SAND, x+2, 39, x+2, 45)
        d.line(WHITE, x, 44, x+1, 44)
        d.line(CLAY, x, 46, x+1, 46)
        if i % 7 in (0, 1, 3, 4, 5):
            d.rect(x+1, 38, x+2, 42, INK)
            d.dot(NAVY, x+1, 39)
    for x in (0, 93):
        d.rect(x, 36, x+8, 47, CEDAR, INK, 2)
        d.line(HONEY, x+1, 43, x+1, 39, x+3, 37, x+6, 37)
        d.line(BARK, x+1, 45, x+7, 45, x+7, 38)
        d.line(OAK, x+2, 44, x+6, 44)


def toss_pillow(d, x, y, right):
    # Slightly pinched corners, rolled seams and embroidery on the bias.
    def path(color, *coords, edge=INK):
        d.poly(color, *(y+v if i % 2 else x+(25-v if right else v)
                        for i, v in enumerate(coords)), edge=edge)

    dark, mid, light, hi = (SAND, FLAX, MILK, WHITE) if right else (WINE, RUSSET, CORAL, PEACH)
    path(dark, 0, 6, 2, 4, 7, 4, 14, 1, 18, 1, 20, 0, 21, 5, 24, 13,
         24, 18, 25, 21, 21, 21, 13, 24, 8, 24, 5, 25, 5, 21, 2, 16, 1, 10)
    path(mid, 1, 6, 8, 5, 16, 2, 19, 2, 23, 13, 22, 19, 15, 22,
         7, 23, 3, 15, edge=None)
    path(light, 2, 6, 8, 5, 15, 2, 19, 2, 21, 13, 19, 18, 11, 21,
         7, 20, 3, 14, 4, 10, edge=None)
    path(hi, 3, 6, 8, 5, 14, 3, 18, 3, 11, 5, 7, 7, edge=None)
    path(mid, 2, 7, 6, 9, 4, 9, edge=None)
    path(light, 21, 18, 24, 20, 20, 19, edge=None)
    if right:
        for a, b in ((6, 6), (5, 11), (4, 16)):
            for j in range(3):
                xx, yy = x+a+5*j, y+b+j
                col = TEAL if (j+b) % 2 else CORAL
                d.line(col, xx, yy+1, xx+1, yy, xx+3, yy+3)
                d.dot(GOLD, xx+2, yy+1)
    else:
        d.mark(x+6, y+6, {'o': MILK, 'x': GOLD, 'a': RUSSET, 'g': LEMON}, (
            '......oo......', '..oo.oooo.oo..', '.oooo.oo.oooo.', '..ooo.oo.ooo..',
            '....o.oo.o....', '.ooo.agxx.ooo.', 'ooooogxxxooooo', '.ooo.xxaa.ooo.',
            '....o.oo.o....', '..ooo.oo.ooo..', '.oooo.oo.oooo.', '..oo.oooo.oo..',
            '......oo......'))


def sofa(d):
    for x, s in ((11, -1), (114, 1)):
        d.poly(CEDAR, x-5, 56, x+5, 56, x+3+2*s, 64, x+2+2*s, 65,
               x-2+2*s, 65, x-3+2*s, 64)
        d.line(HONEY, x-3, 59, x-2+2*s, 63, x+2*s, 63)
        d.line(BARK, x+3, 59, x+2+2*s, 63)
    d.rect(3, 41, 122, 59, BARK, INK, 5)
    d.line(HONEY, 8, 57, 117, 57)
    d.line(OAK, 10, 58, 113, 58)
    d.line(SUN, 11, 57, 25, 57)
    d.rect(4, 0, 121, 51, PINE, INK, 10)
    d.rect(6, 1, 118, 41, TEAL, r=8)
    d.line(SEA, 6, 22, 6, 8, 8, 4, 12, 2, 22, 2)
    d.rect(10, 23, 115, 53, DEEP, r=7)
    for x in (9, 63):
        d.rect(x, 0, x+53, 37, PINE, INK, 8)
        d.rect(x+1, 1, x+51, 33, TEAL, r=7)
        d.rect(x+2, 1, x+49, 26, SEA, r=7)
        d.rect(x+2, 6, x+50, 29, TEAL, r=6)
        d.line(MINT, x+2, 11, x+2, 7, x+4, 4, x+8, 2, x+39, 2)
        d.line(SEA, x+2, 10, x+2, 23)
        d.line(SEA, x+4, 9, x+6, 6, x+11, 5, x+38, 5, x+44, 6)
        d.line(PINE, x+7, 31, x+13, 29, x+23, 30, x+39, 29, x+47, 31)
        for a in (x+14, x+39):
            # Stitched tufts with a short crease and a sunlit lower edge.
            d.line(PINE, a-3, 14, a, 17, a+3, 14)
            d.line(PINE, a-2, 20, a, 18, a+2, 20)
            d.line(SEA, a-2, 19, a, 20, a+2, 19)
            d.oval(a-1, 16, a+1, 18, TEAL, DEEP)
            d.dot(MINT, a-1, 17)
        # Tension folds at the ends of the back piping.
        d.line(SEA, x+4, 8, x+6, 11, x+9, 12)
        d.line(PINE, x+44, 13, x+47, 10, x+48, 8)
        d.line(PINE, x+21, 29, x+24, 27, x+25, 25)
        d.line(SEA, x+24, 29, x+26, 26)
        d.dot(SEA, x+9, 18, x+18, 15, x+20, 15, x+32, 18, x+33, 18)
        # Deep seat with a lighter plane and welt along the edge.
        a = 13 if x == 9 else 63
        d.rect(a, 32, a+49, 55, PINE, INK, 6)
        d.rect(a+1, 33, a+48, 52, TEAL, r=5)
        d.rect(a+1, 33, a+47, 46, SEA, r=5)
        d.line(TEAL, a+4, 36, a+8, 34, a+39, 34, a+45, 36)
        d.line(PINE, a+2, 45, a+6, 47, a+43, 47, a+47, 45)
        d.line(MINT, a+3, 44, a+6, 45, a+37, 45)
        d.line(SEA, a+6, 48, a+41, 48)
        d.line(PINE, a+42, 51, a+46, 49)
        d.line(TEAL, a+40, 38, a+43, 37, a+44, 36)
        d.line(TEAL, a+7, 38, a+10, 40)
        d.dot(MINT, a+33, 42, a+34, 42, a+37, 41)
        d.dot(MINT, a+39, 45, a+40, 45, a+6, 43)
    d.oval(12, 32, 41, 43, TEAL, None)
    d.oval(72, 33, 101, 44, TEAL, None)
    toss_pillow(d, 15, 16, False)
    toss_pillow(d, 74, 17, True)
    for x in (0, 108):
        d.rect(x, 23, x+17, 56, PINE, INK, 6)
        d.rect(x+1, 24, x+16, 51, TEAL, r=5)
        d.rect(x+1, 24, x+15, 38, SEA, r=5)
        d.line(MINT, x+2, 34, x+2, 29, x+4, 26, x+7, 25, x+11, 25)
        d.rect(x, 35, x+17, 56, TEAL, INK, 6)
        d.rect(x+3, 37, x+15, 54, PINE, r=5)
        d.rect(x+2, 37, x+13, 52, TEAL, r=5)
        d.line(SEA, x+2, 49, x+2, 41, x+5, 38, x+10, 38, x+13, 40)
        d.line(MINT, x+5, 37, x+10, 37)
        d.line(DEEP, x+10, 55, x+14, 53, x+16, 49)
        d.dot(SEA, x+4, 50, x+5, 51)


def bed_pillow(d, x, flip):
    def panel(color, *coords, edge=None):
        d.poly(color, *(v if i % 2 else x+(41-v if flip else v)
                        for i, v in enumerate(coords)), edge=edge)

    panel(SAND, 1, 13, 6, 14, 13, 12, 31, 12, 37, 14, 40, 13, 39, 17,
          41, 26, 40, 31, 36, 30, 10, 33, 4, 31, 0, 32, 1, 28, 2, 19, edge=INK)
    panel(FLAX, 2, 14, 6, 15, 14, 13, 31, 13, 38, 15, 38, 18, 39, 23,
          37, 27, 9, 31, 2, 29, 4, 19)
    panel(MILK, 4, 17, 13, 13, 30, 13, 36, 15, 38, 24, 33, 27, 8, 28,
          4, 25, 6, 21)
    panel(WHITE, 6, 17, 13, 14, 29, 14, 33, 15, 13, 16, 5, 19)
    panel(SAND, 4, 17, 9, 19, 5, 18)
    panel(FLAX, 30, 23, 36, 21, 34, 23)
    for j in range(17, 28, 3):
        a = x+34 if flip else x+7
        d.line(SEA, a, j, a, j+1)
    star(d, x+21, 21, GOLD, OCHRE)
    d.dot(LEMON, x+20, 20, x+21, 21)
    for a, b in ((x+13, 22), (x+28, 18)):
        d.line(CORAL, a, b-1, a, b+1)
        d.line(CORAL, a-1, b, a+1, b)
    d.dot(TEAL, x+16, 17, x+26, 24, x+30, 20)


def wave(d, x):
    # Breaking crest, the curved hollow beneath it, and a trail of white foam.
    d.poly(TEAL, x, 50, x+6, 49, x+12, 45, x+17, 40, x+22, 39, x+26, 40,
           x+28, 43, x+24, 42, x+22, 44, x+23, 47, x+27, 49, x+32, 50,
           x+32, 55, x, 55, edge=None)
    d.line(ICE, x, 50, x+6, 49, x+11, 46, x+16, 41, x+20, 39, x+25, 39,
           x+28, 41, x+28, 43, x+26, 42, x+23, 42, x+22, 44, x+23, 46)
    d.line(MILK, x+13, 45, x+18, 41, x+22, 40, x+26, 40)
    d.line(MINT, x+5, 51, x+11, 49, x+16, 45, x+18, 44)
    d.line(PINE, x+13, 52, x+17, 50, x+19, 47, x+20, 44)
    d.line(SEA, x+20, 51, x+22, 49, x+28, 51)
    d.dot(WHITE, x+12, 42, x+15, 39, x+24, 44, x+29, 45, x+30, 43)
    d.dot(MINT, x+10, 52, x+12, 51, x+24, 48, x+29, 50)
    d.line(LEMON, x+6, 39, x+6, 43)
    d.line(LEMON, x+5, 41, x+7, 41)


def bed(d):
    # Curved head rail and narrow tongue-and-groove boards.
    d.poly(CEDAR, 7, 10, 20, 6, 35, 2, 47, 0, 62, 0, 74, 2, 89, 6,
           102, 10, 104, 41, 6, 41)
    for x in range(13, 100, 9):
        y = 6 + (abs(54-x)//10)
        d.rect(x, y, x+7, 26, HONEY)
        d.line(SUN, x, y+1, x, 23)
        d.line(BARK, x+8, y, x+8, 22)
    d.poly(OAK, 8, 9, 20, 6, 35, 2, 47, 0, 62, 0, 74, 2, 89, 6, 101, 9,
           101, 14, 85, 10, 67, 6, 42, 6, 24, 10, 8, 14)
    d.line(SUN, 11, 10, 22, 7, 35, 3, 47, 1, 62, 1, 73, 3, 88, 7, 97, 9)
    d.line(HONEY, 32, 6, 44, 4, 66, 4, 83, 8)
    for x in (7, 102):
        d.rect(x-4, 11, x+4, 47, CEDAR, INK, 1)
        d.rect(x-3, 14, x, 40, HONEY)
        d.line(SUN, x-3, 15, x-3, 36)
        d.oval(x-5, 3, x+5, 13, BARK)
        d.oval(x-4, 4, x+3, 11, HONEY, None)
        d.line(BUTTER, x-3, 7, x-2, 5, x, 5)
        d.rect(x-5, 13, x+5, 15, HONEY, INK, 1)
        d.rect(x-4, 72, x+4, 81, CEDAR, INK, 2)
        d.line(HONEY, x-2, 75, x-2, 79, x, 79)
    d.rect(2, 58, 107, 77, BARK, INK, 3)
    d.line(OAK, 4, 75, 105, 75)
    d.line(HONEY, 12, 75, 54, 75)
    d.rect(6, 18, 103, 47, FLAX, INK, 6)
    bed_pillow(d, 12, False)
    bed_pillow(d, 56, True)
    # The quilt falls over the front and both sides of the bed.
    d.poly(PINE, 0, 51, 4, 32, 8, 28, 101, 28, 105, 32, 109, 51,
           109, 68, 107, 72, 103, 73, 98, 72, 86, 74, 68, 73, 45, 74,
           25, 73, 13, 74, 7, 72, 3, 73, 0, 70)
    d.poly(SEA, 2, 52, 5, 33, 104, 33, 107, 52, 103, 55, 7, 55, edge=None)
    for x in (7, 39, 71):
        wave(d, x)
    d.rect(5, 53, 104, 68, TEAL, r=2)
    # Two staggered rows of seigaiha fans on the hanging panel.
    for y, start in ((63, 15), (69, 7)):
        for x in range(start, 104, 16):
            for radius, col in ((8, PINE), (7, SEA), (5, SEA), (3, SEA)):
                d.arc(col, (x-radius, y-radius, x+radius, y+radius), 180, 360)
            d.dot(MINT, x-2, y-6, x-1, y-7)
        d.rect(5, y, 104, y+1, TEAL)
    d.line(MINT, 6, 53, 32, 53, 40, 54, 68, 54, 79, 53, 102, 53)
    d.line(SEA, 6, 70, 101, 70)
    d.line(DEEP, 8, 71, 25, 72, 41, 72, 63, 71, 90, 72, 100, 71)
    for x, s in ((0, 1), (109, -1)):
        d.poly(TEAL if s == 1 else PINE, x+1*s, 51, x+6*s, 34, x+9*s, 35,
               x+7*s, 54, x+10*s, 68, x+7*s, 71, x+s, 69, edge=None)
        d.line(SEA if s == 1 else TEAL, x+2*s, 67, x+2*s, 53, x+6*s, 36)
        d.line(DEEP, x+5*s, 69, x+5*s, 60, x+7*s, 56, x+8*s, 49)
        d.line(PINE, x+12*s, 71, x+11*s, 64, x+12*s, 59)
    d.poly(FLAX, 3, 34, 6, 26, 10, 25, 28, 26, 45, 25, 70, 26,
           95, 25, 102, 26, 106, 34, 104, 38, 97, 36, 85, 36, 76, 37,
           57, 36, 39, 37, 25, 36, 12, 36, 5, 38)
    d.poly(MILK, 5, 34, 7, 27, 10, 26, 28, 27, 45, 26, 70, 27, 95, 26,
           101, 27, 104, 34, 90, 33, 75, 34, 52, 33, 35, 34, 18, 33, edge=None)
    d.line(WHITE, 7, 31, 9, 28, 36, 28, 44, 27, 55, 27)
    d.line(TEAL, 6, 35, 14, 32, 39, 33, 54, 32, 77, 33, 94, 32, 103, 35)
    d.line(SEA, 9, 32, 14, 30, 39, 31, 54, 30, 77, 31, 94, 30, 101, 32)
    d.line(SAND, 12, 27, 15, 29, 18, 29)
    d.line(SAND, 96, 28, 90, 29)


def whale(d):
    # A little stuffed water spout and a forked tail above the fluke seam.
    d.poly(SKY, 9, 6, 5, 3, 5, 1, 7, 1, 9, 3, 10, 0, 12, 0, 12, 3,
           15, 1, 16, 2, 16, 3, 12, 6)
    d.dot(ICE, 11, 1, 7, 2, 14, 3)
    d.poly(BLUE, 18, 14, 24, 11, 22, 8, 22, 5, 25, 6, 26, 8,
           29, 6, 30, 6, 30, 9, 27, 12, 25, 16, 21, 18, 17, 18)
    d.line(SKY, 23, 7, 25, 10, 28, 8)
    d.line(DENIM, 23, 16, 26, 12, 28, 10)
    d.poly(DENIM, 0, 12, 1, 9, 4, 6, 8, 5, 13, 5, 17, 6,
           20, 9, 22, 12, 24, 12, 24, 16, 20, 19, 14, 20, 7, 20, 2, 18, 0, 15)
    d.poly(BLUE, 1, 12, 2, 9, 5, 7, 9, 6, 14, 6, 18, 8, 21, 12,
           24, 13, 23, 15, 16, 17, 4, 17, 1, 15, edge=None)
    d.line(SKY, 2, 11, 4, 8, 8, 6, 12, 6)
    d.line(ICE, 5, 8, 8, 7)
    d.poly(MILK, 2, 16, 8, 16, 12, 17, 19, 17, 17, 18, 12, 19, 7, 19,
           4, 18, edge=None)
    d.oval(5, 10, 8, 13, INK)
    d.dot(WHITE, 6, 11)
    d.line(INK, 1, 13, 2, 14, 4, 14)
    d.line(CORAL, 8, 14, 10, 14)
    d.poly(DENIM, 13, 14, 16, 14, 19, 17, 19, 19, 16, 19, 13, 17, edge=NAVY)
    d.line(SKY, 14, 15, 16, 15, 18, 17)
    d.line(LEMON, 15, 8, 15, 12)
    d.line(LEMON, 13, 10, 17, 10)
    d.dot(MILK, 19, 10, 20, 12, 22, 13)


def tap(d, x):
    d.oval(x-3, 14, x+3, 17, OCHRE)
    d.rect(x-1, 11, x+1, 15, GOLD, INK)
    d.rect(x-3, 10, x+3, 12, GOLD, INK, 1)
    d.line(LEMON, x-2, 11, x, 11)
    d.dot(INK, x, 9)


def cupboard_panel(d, x, u, y, v):
    d.rect(x, y, u, v, BLUE, INK, 1)
    d.line(SKY, x+1, v-2, x+1, y+1, u-2, y+1)
    d.line(DENIM, x+2, v-1, u-1, v-1, u-1, y+2)
    if v-y > 12:
        d.rect(x+4, y+4, u-4, v-4, BLUE, DENIM, 1)
        d.line(NAVY, x+4, y+5, x+5, y+4, u-5, y+4)
        d.line(SKY, x+5, v-3, u-4, v-3, u-3, v-4, u-3, y+5)
        d.line(DENIM, x+7, y+7, x+7, y+10)
        d.line(SKY, x+9, v-6, x+13, v-6)


def counter(d):
    # A painted Shaker cabinet and the striped tea towel over its rail.
    d.rect(5, 36, 134, 67, NAVY, INK, 2)
    for x in (6, 125):
        d.rect(x, 63, x+8, 69, DENIM, INK, 1)
        d.line(BLUE, x+1, 68, x+3, 68)
    d.rect(3, 32, 136, 65, DENIM, INK, 2)
    d.line(BLUE, 5, 64, 134, 64)
    for x, u in ((5, 33), (35, 65), (66, 96)):
        cupboard_panel(d, x, u, 36, 63)
    for x in (60, 71):
        d.oval(x-2, 43, x+2, 48, NAVY, None)
        d.oval(x-2, 42, x+2, 46, GOLD)
        d.dot(LEMON, x-1, 43, x, 43, x-1, 44)
        d.dot(OCHRE, x+1, 45)
    for x in (36, 94):
        for y in (41, 55):
            d.rect(x, y, x+1, y+3, NAVY)
            d.line(FLAX, x, y+1, x, y+2)
    for y in (36, 45, 54):
        cupboard_panel(d, 98, 134, y, y+9)
        pull(d, 116, y+5)
    d.rect(7, 40, 31, 43, OCHRE, INK, 1)
    d.line(LEMON, 8, 41, 29, 41)
    d.poly(FLAX, 11, 41, 13, 39, 24, 39, 26, 40, 27, 57, 25, 60,
           19, 59, 16, 60, 10, 59)
    d.rect(12, 40, 20, 58, MILK, r=1)
    for y in (42, 54, 56):
        d.line(CORAL, 12, y, 16, y+1, 21, y, 25, y+1)
    d.line(SAND, 22, 41, 23, 50, 23, 58)
    d.line(WHITE, 13, 53, 13, 41, 19, 40)
    d.line(FLAX, 16, 47, 15, 53)
    # Tile splashback over a butcher block, with an inset porcelain sink.
    d.rect(4, 8, 135, 20, FLAX, INK, 2)
    for x in range(5, 135, 10):
        d.rect(x, 9, x+8, 16, MILK)
        d.line(WHITE, x, 15, x, 9, x+7, 9)
        if x % 20 == 5:
            d.line(SEA, x+4, 11, x+4, 14)
            d.line(SEA, x+3, 12, x+5, 12)
    d.rect(0, 27, 139, 35, CEDAR, INK, 2)
    d.line(OAK, 1, 33, 138, 33)
    d.line(HONEY, 3, 34, 134, 34)
    d.poly(HONEY, 0, 27, 4, 17, 135, 17, 139, 27, 139, 30, 137, 32,
           2, 32, 0, 30)
    for y in (19, 24, 28):
        d.line(OAK, 4, y, 34, y, 39, y-1, 121, y-1, 132, y)
    d.line(SUN, 1, 29, 5, 18, 134, 18)
    d.line(BUTTER, 2, 31, 103, 31)
    d.line(SUN, 104, 31, 137, 31)
    d.line(CARAMEL, 8, 29, 18, 29, 23, 28, 31, 28)
    d.rect(38, 17, 90, 30, FLAX, INK, 4)
    d.rect(39, 18, 89, 28, WHITE, r=3)
    d.rect(42, 19, 86, 27, SKY, NAVY, 3)
    d.rect(43, 20, 85, 24, DENIM, r=2)
    d.rect(44, 22, 84, 26, BLUE, r=2)
    d.rect(46, 24, 82, 26, SKY, r=1)
    d.oval(61, 24, 66, 26, NAVY, DENIM)
    d.line(ICE, 46, 23, 47, 22, 52, 22)
    d.line(WHITE, 75, 25, 79, 25)
    d.dot(ICE, 54, 22, 72, 25)
    tap(d, 51)
    tap(d, 77)
    d.oval(61, 14, 69, 18, OCHRE)
    d.poly(OCHRE, 63, 16, 63, 6, 61, 4, 58, 4, 56, 6, 56, 9,
           52, 9, 52, 6, 53, 3, 57, 0, 62, 0, 66, 3, 67, 6, 67, 16)
    d.line(GOLD, 53, 7, 54, 4, 57, 1, 62, 1, 65, 4, 65, 15)
    d.line(LEMON, 53, 6, 55, 3, 58, 1, 61, 1)
    d.line(LEMON, 64, 7, 64, 15)
    d.rect(52, 8, 56, 10, GOLD, INK, 1)
    d.line(LEMON, 62, 16, 64, 16)
    # Two little oil bottles and a basil pot.
    for x, y, col, hi in ((24, 5, PINE, SEA), (31, 10, CEDAR, GOLD)):
        d.rect(x+1, y, x+5, y+8, col, INK, 1)
        d.rect(x+1, y, x+5, y+2, HONEY, INK, 1)
        d.rect(x, y+6, x+6, 23, col, INK, 2)
        d.line(hi, x+1, 21, x+1, y+8, x+2, y+7)
        d.rect(x+1, 17, x+5, 20, MILK)
        d.line(RUSSET, x+2, 18, x+4, 18)
    d.line(PINE, 15, 18, 14, 7)
    for x, y, s in ((15, 9, -1), (15, 12, 1), (14, 15, -1), (15, 17, 1)):
        d.poly('#809946', x, y, x+s, y-4, x+3*s, y-6, x+7*s, y-6,
               x+6*s, y-2, x+4*s, y)
        d.line('#c4d965', x+2*s, y-2, x+5*s, y-5)
    d.poly(CORAL, 8, 16, 21, 16, 19, 24, 17, 25, 12, 25, 10, 24)
    d.line(RUSSET, 19, 18, 18, 23, 16, 24)
    d.line(PEACH, 11, 18, 12, 22)
    d.rect(8, 15, 21, 18, PEACH, INK, 1)
    # Cutting board with a thumb hole, blue-rimmed plates and a salt crock.
    d.rect(102, 1, 109, 16, HONEY, INK, 3)
    d.oval(104, 3, 107, 5, INK)
    d.rect(95, 8, 116, 21, CEDAR, INK, 4)
    d.rect(96, 9, 114, 20, HONEY, r=3)
    d.line(SUN, 97, 17, 97, 11, 100, 9, 110, 9)
    d.line(OAK, 111, 11, 111, 14, 110, 16, 110, 19)
    d.line(CARAMEL, 101, 12, 101, 17)
    for y in (24, 21, 18):
        d.oval(94, y, 116, y+5, MILK)
        d.line(BLUE, 97, y+3, 101, y+4, 111, y+4, 114, y+3)
    d.oval(98, 19, 112, 21, FLAX, BLUE)
    d.rect(120, 12, 133, 25, FLAX, INK, 3)
    d.rect(121, 13, 129, 23, MILK, r=2)
    d.oval(122, 16, 130, 22, TEAL, PINE)
    d.line(MILK, 124, 19, 128, 19)
    d.dot(LEMON, 126, 17, 126, 21)
    d.oval(124, 6, 129, 11, GOLD)
    d.oval(119, 9, 134, 14, CORAL)
    d.line(PINK, 121, 11, 124, 10, 129, 10)
    d.line(RUSSET, 122, 13, 131, 13)


def tea(d):
    d.rect(0, 13, 47, 23, BARK, INK, 5)
    d.rect(0, 11, 47, 21, HONEY, INK, 5)
    d.rect(2, 13, 45, 19, CEDAR, BARK, 3)
    d.line(SUN, 2, 18, 5, 20, 22, 20)
    d.line(OAK, 6, 22, 36, 22)
    # Bamboo handle behind the pot and a tapering porcelain spout.
    d.oval(5, 0, 25, 18, HONEY)
    d.oval(8, 3, 22, 16, (0, 0, 0, 0))
    d.line(BUTTER, 6, 8, 7, 5, 10, 2, 15, 1)
    for x in (14, 17):
        d.line(CEDAR, x, 1, x, 2)
    d.poly(FLAX, 22, 11, 25, 11, 27, 6, 31, 6, 30, 9, 29, 10, 27, 15,
           23, 17, 20, 16)
    d.line(MILK, 25, 13, 28, 7, 30, 7)
    d.line(TEAL, 27, 8, 29, 8)
    d.oval(5, 7, 25, 19, SAND)
    d.oval(6, 8, 23, 17, FLAX, None)
    d.oval(6, 8, 20, 16, MILK, None)
    d.line(WHITE, 8, 13, 8, 11, 10, 10)
    d.line(TEAL, 7, 15, 10, 17, 20, 17, 23, 15)
    for x in (10, 15, 20):
        d.line(TEAL, x-1, 12, x, 15, x+1, 12)
        d.dot(CORAL, x, 12)
    d.oval(8, 6, 22, 10, TEAL)
    d.line(SEA, 10, 8, 12, 7, 19, 7)
    d.line(MINT, 10, 8, 13, 8)
    d.rect(13, 5, 17, 7, GOLD, INK, 1)
    d.dot(LEMON, 14, 6)
    d.oval(28, 15, 45, 20, MILK)
    d.line(BLUE, 31, 18, 34, 19, 40, 19, 43, 18)
    d.oval(39, 10, 45, 15, FLAX)
    d.oval(41, 11, 44, 14, CEDAR)
    d.poly(MILK, 30, 10, 42, 10, 41, 15, 39, 18, 33, 18, 31, 15)
    d.line(FLAX, 40, 12, 39, 16, 35, 17)
    d.line(TEAL, 32, 14, 34, 15, 38, 15, 40, 14)
    d.oval(30, 8, 42, 12, MILK)
    d.oval(32, 9, 40, 11, OCHRE, None)
    d.line(GOLD, 33, 10, 37, 10)
    d.dot(WHITE, 33, 10)


def plate(d):
    d.oval(2, 5, 29, 12, SKY)
    d.oval(0, 2, 31, 11, MILK)
    d.oval(2, 3, 29, 10, WHITE, BLUE)
    d.oval(4, 4, 27, 9, FLAX, None)
    # Shortbread, chocolate chips and a jam thumbprint.
    for i, (x, y) in enumerate(((6, 0), (16, 0), (12, 3), (4, 3), (21, 3))):
        d.oval(x, y, x+8, y+6, CEDAR, BARK)
        d.oval(x, y, x+8, y+4, SUN if i != 1 else HONEY, BARK)
        d.line(BUTTER, x+1, y+2, x+3, y+1, x+5, y+1)
        if i in (0, 2):
            d.line(RUSSET, x+3, y+2, x+5, y+2)
            d.dot(CORAL, x+3, y+2, x+4, y+3)
        else:
            d.dot(PLUM, x+2, y+2, x+5, y+1, x+4, y+3, x+6, y+3)
    # Pink heart-shaped preserve in a ring of icing.
    d.mark(13, 4, {'o': MILK, 'r': RUSSET, 'c': CORAL, 'p': PEACH}, (
        '.ooooo.', 'opcorro', 'oorcroo', '.ooroo.'))
    d.line(LEMON, 23, 5, 24, 4, 26, 4)
    d.dot(WHITE, 3, 8, 5, 9, 14, 10)


def book(d):
    d.poly(TEAL, 0, 10, 2, 2, 27, 2, 29, 10, 29, 13, 18, 13, 15, 14,
           13, 14, 11, 13, 0, 13)
    d.poly(SAND, 1, 10, 13, 9, 28, 10, 28, 12, 18, 12, 14, 13, 11, 12, 1, 12,
           edge=BARK)
    d.poly(MILK, 1, 10, 3, 1, 8, 0, 12, 0, 15, 2, 18, 0, 23, 0,
           26, 1, 28, 10, 19, 10, 15, 12, 11, 10)
    d.line(WHITE, 2, 9, 4, 2, 9, 1)
    d.line(FLAX, 13, 2, 13, 9, 16, 10, 16, 3)
    d.line(CLAY, 14, 2, 14, 10)
    d.rect(5, 3, 7, 5, CORAL, RUSSET)
    for x, y, n in ((9, 3, 3), (9, 5, 2), (4, 7, 5), (10, 7, 2), (18, 3, 5),
                    (18, 5, 3), (22, 5, 3), (18, 7, 6), (18, 9, 2)):
        d.line(CLAY, x, y, x+n-1, y)
    d.line(SEA, 2, 12, 10, 12)
    d.poly(CORAL, 21, 8, 24, 8, 25, 14, 23, 13, 21, 14, edge=WINE)
    d.rect(22, 8, 23, 12, CORAL)
    d.line(PEACH, 22, 8, 22, 10)


def journal(d):
    d.rect(0, 2, 18, 13, BARK, INK, 2)
    d.rect(2, 8, 17, 12, FLAX, BARK, 1)
    d.line(MILK, 4, 11, 15, 11)
    d.poly(HONEY, 0, 9, 2, 1, 4, 0, 17, 0, 18, 1, 18, 9, 17, 10, 1, 10)
    d.line(SUN, 2, 8, 3, 2, 5, 1, 16, 1)
    d.line(CEDAR, 4, 9, 5, 1)
    d.line(WINE, 14, 1, 14, 9)
    d.line(CORAL, 15, 1, 15, 9)
    d.rect(6, 3, 12, 7, MILK, CEDAR)
    d.line(TEAL, 8, 5, 10, 5)
    for y in (2, 5, 8):
        d.line(INK, 1, y, 3, y)
        d.dot(GOLD, 2, y-1)
    d.poly(TEAL, 20, 1, 22, 1, 22, 3, 19, 11, 16, 13, 16, 10)
    d.line(MINT, 21, 2, 18, 9)
    d.line(GOLD, 20, 4, 21, 4)
    d.line(GOLD, 17, 11, 18, 10)
    d.dot(LEMON, 17, 11, 20, 6, 21, 4)


def floor_lamp(d, on=False):
    # A turned standard and two tiers of lacquer on the foot.
    lit = LEMON if on else SUN
    d.oval(2, 76, 29, 86, BARK)
    d.oval(2, 74, 29, 84, CEDAR)
    d.arc(HONEY, (3, 75, 27, 82), 100, 286)
    d.line(lit, 5, 80, 8, 81, 13, 81)
    d.oval(7, 73, 24, 80, OAK)
    d.line(BARK, 12, 79, 19, 79, 22, 77)
    d.line(lit, 9, 77, 10, 75, 14, 74)
    d.rect(13, 29, 18, 75, BARK, INK)
    d.line(HONEY, 14, 34, 14, 74)
    d.line(CEDAR, 15, 37, 15, 73)
    d.line(lit, 14, 46, 14, 61)
    d.oval(11, 66, 20, 76, CEDAR)
    d.line(OAK, 13, 73, 12, 71, 14, 68, 15, 68)
    d.line(lit, 13, 70, 14, 68)
    d.line(BARK, 16, 75, 19, 72)
    d.oval(11, 33, 20, 44, BARK)
    d.oval(12, 34, 18, 42, OAK, None)
    d.line(lit, 13, 39, 13, 37, 15, 35)
    for y in (33, 43, 65, 74):
        d.rect(11, y, 20, y+2, OCHRE, INK, 1)
        d.line(GOLD, 12, y+1, 16, y+1)
        d.dot(LEMON, 13, y+1)
    d.line(INK, 24, 26, 24, 41)
    for y in (32, 35, 38):
        d.dot(OCHRE, 24, y)
    d.oval(22, 40, 26, 45, CORAL)
    d.line(PINK, 23, 42, 24, 41)
    d.oval(13, 0, 18, 5, OCHRE)
    d.line(LEMON, 14, 2, 16, 1)
    # Wide pleats on the linen shade. Lighting changes the dye values only.
    edge, low, mid, high, gleam = (
        ('#e9763b', '#ffad38', '#ffda60', '#fff3a0', '#ffffde') if on
        else (CLAY, SAND, FLAX, MILK, WHITE))
    d.oval(0, 23, 31, 32, mid if on else SAND)
    d.oval(3, 25, 28, 31, high if on else CLAY, None)
    d.oval(11, 25, 20, 33, gleam if on else FLAX, low if on else INK)
    d.poly(mid, 0, 26, 6, 5, 9, 3, 22, 3, 25, 5, 31, 26, 29, 28,
           23, 29, 8, 29, 2, 28)
    d.poly(high, 2, 25, 7, 6, 18, 5, 20, 27, 8, 27, edge=None)
    d.poly(low, 22, 6, 24, 6, 30, 26, 27, 27, 26, 24, edge=None)
    d.poly(gleam, 7, 24, 11, 6, 13, 6, 12, 26, 9, 26, edge=None)
    if on:
        d.poly(gleam, 11, 26, 12, 13, 15, 9, 18, 11, 21, 26, edge=None)
        d.line(high, 22, 18, 23, 26)
    for a, b, col in ((10, 5, mid), (14, 13, high if on else mid), (19, 21, low), (22, 26, low)):
        d.line(col, a, 7, b, 26)
    d.line(gleam, 3, 23, 7, 8)
    d.oval(6, 3, 25, 7, edge)
    d.line(mid, 8, 5, 11, 4, 20, 4, 23, 5)
    d.line(high, 10, 5, 19, 5)
    d.line(edge, 1, 26, 7, 28, 24, 28, 30, 26)
    d.line(gleam, 3, 25, 8, 27, 23, 27, 27, 26)
    for x in range(6, 27, 4):
        d.dot(low, x, 25, x+1, 25)


def desk_lamp(d, on=False):
    # Double swing arm with spring and brass pivot screws.
    d.oval(1, 25, 19, 31, PINE)
    d.oval(2, 24, 18, 29, TEAL)
    d.line(SEA, 3, 27, 5, 25, 12, 25)
    d.line(LEMON if on else MINT, 6, 25, 10, 25)
    d.line(DEEP, 13, 28, 16, 27)
    d.dot(GOLD if on else CORAL, 15, 25, 16, 25)
    d.poly(PINE, 8, 26, 1, 12, 4, 11, 12, 24, 12, 26)
    d.line(SEA, 2, 13, 9, 25)
    d.poly(OCHRE, 4, 12, 6, 12, 12, 21, 11, 24)
    d.line(GOLD, 6, 14, 11, 21)
    d.poly(TEAL, 1, 10, 13, 1, 16, 3, 4, 14)
    d.line(SEA, 4, 9, 13, 2)
    d.poly(DEEP, 5, 12, 14, 5, 15, 6, 5, 15)
    d.line(GOLD, 6, 13, 13, 7)
    for x, y in ((3, 12), (14, 3), (10, 25)):
        d.oval(x-3, y-3, x+3, y+3, PINE)
        d.oval(x-1, y-1, x+1, y+1, GOLD, OCHRE)
        d.dot(LEMON, x-1, y-1)
    d.poly(DEEP, 12, 2, 15, 0, 19, 3, 16, 7)
    d.line(SEA, 14, 2, 15, 2, 17, 4)
    d.poly(TEAL, 13, 11, 14, 6, 17, 3, 21, 2, 25, 4, 28, 6, 16, 18,
           14, 16)
    d.poly(PINE, 14, 13, 19, 10, 24, 5, 27, 6, 16, 17, edge=None)
    d.line(SEA, 14, 11, 15, 7, 17, 5, 20, 3, 22, 3)
    d.line(MINT, 15, 9, 16, 6, 18, 5)
    d.line(DEEP, 18, 6, 19, 5)
    d.dot(DEEP, 21, 5)
    # The shade opens to the right, over the book on the desk.
    d.poly(GOLD if on else SAND, 15, 16, 17, 12, 23, 7, 27, 5, 28, 6,
           28, 9, 25, 13, 19, 18, 16, 18)
    d.line(LEMON if on else FLAX, 17, 16, 20, 12, 25, 8, 27, 7)
    d.line(WHITE if on else MINT, 16, 15, 18, 12, 24, 7, 26, 6)
    d.oval(20, 10, 27, 17, '#ffffce' if on else '#e3d8ba', OCHRE if on else INK)
    d.line('#ffffff' if on else WHITE, 21, 13, 23, 11, 24, 11)
    d.line(LEMON if on else SAND, 22, 16, 25, 16, 26, 14)
    d.line(GOLD if on else CLAY, 18, 17, 22, 12, 26, 9)
    if on:
        d.line(LEMON, 17, 17, 21, 12, 27, 7)
        d.line(WHITE, 19, 16, 22, 12, 26, 10)
        d.line(SEA, 13, 26, 16, 26, 17, 27)
        d.line(LEMON, 14, 25, 16, 25)
        d.line(BUTTER, 10, 20, 11, 21)
        d.line(SEA, 15, 15, 17, 11, 23, 6)
        d.dot(LEMON, 12, 24, 11, 23)


def telescope(d):
    # Splayed ash tripod, metal shoes, spreader and altitude wheel.
    for side in (-1, 1):
        def leg(color, *pairs, edge=INK):
            d.poly(color, *(21+side*n if not i % 2 else n for i, n in enumerate(pairs)),
                   edge=edge)
        leg(CEDAR, 1, 24, 5, 24, 20, 50, 19, 52, 16, 52, 2, 31)
        d.line(HONEY, 21+4*side-1, 27, 21+17*side-1, 49)
        d.line(SUN if side < 0 else OAK, 21+6*side-1, 31, 21+12*side-1, 41)
        leg(OCHRE, 9, 37, 12, 35, 14, 38, 11, 40)
        d.line(LEMON, 21+10*side, 37, 21+12*side, 36)
        leg(DEEP, 15, 49, 18, 47, 20, 50, 20, 52, 16, 52)
        d.dot(BLUE, 21+17*side, 49)
        d.line(INK, 21+11*side, 39, 21, 44)
        d.line(OCHRE, 21+10*side, 39, 21, 43)
    d.poly(OAK, 18, 26, 24, 26, 23, 54, 19, 54)
    d.line(SUN, 20, 29, 20, 50)
    d.line(CEDAR, 22, 30, 22, 50)
    d.rect(18, 39, 24, 42, OCHRE, INK, 1)
    d.line(LEMON, 19, 40, 21, 40)
    d.rect(19, 51, 23, 55, DEEP, INK, 1)
    d.dot(BLUE, 20, 52)
    d.rect(17, 17, 25, 27, PINE, INK, 2)
    d.rect(14, 25, 28, 29, OCHRE, INK, 1)
    d.line(GOLD, 15, 26, 26, 26)
    d.line(LEMON, 16, 26, 20, 26)
    d.rect(26, 21, 33, 23, OCHRE, INK)
    d.rect(31, 19, 34, 25, DEEP, INK, 1)
    d.line(BLUE, 32, 20, 32, 22)
    # Nested brass draw tubes, eyepiece and dark teal leather sleeve.
    d.poly(OCHRE, 2, 20, 13, 14, 16, 20, 5, 25)
    d.line(LEMON, 3, 21, 13, 16)
    d.poly(DEEP, 0, 20, 4, 18, 8, 25, 4, 27, 2, 25)
    d.line(BLUE, 1, 21, 4, 20)
    d.poly(GOLD, 7, 15, 30, 3, 36, 14, 13, 25, 10, 22)
    d.line(LEMON, 9, 15, 29, 5)
    d.line(BUTTER, 11, 15, 20, 10)
    d.line(OCHRE, 12, 22, 33, 12)
    d.line(BRONZE, 13, 23, 34, 13)
    d.poly(PINE, 15, 10, 26, 5, 32, 16, 21, 21)
    d.line(SEA, 17, 11, 26, 7)
    d.line(TEAL, 18, 12, 26, 8)
    d.line(DEEP, 21, 19, 30, 15)
    d.line(MINT, 19, 10, 22, 9)
    d.dot(GOLD, 22, 13, 25, 12, 27, 11)
    for x, y in ((13, 11), (25, 5)):
        d.poly(OCHRE, x, y, x+2, y-1, x+8, y+10, x+6, y+11)
        d.line(GOLD, x+1, y, x+5, y+7)
        d.dot(LEMON, x+2, y+2, x+2, y+1)
    d.oval(17, 17, 25, 25, OCHRE)
    d.oval(18, 18, 23, 23, GOLD, None)
    d.line(LEMON, 18, 21, 19, 19, 21, 18)
    d.line(INK, 20, 22, 22, 20)
    # A foreshortened glass objective with the sky reflected in its upper arc.
    d.poly(OCHRE, 27, 4, 33, 0, 37, 0, 42, 9, 42, 13, 36, 16, 33, 15, 29, 10)
    d.line(GOLD, 28, 5, 34, 1, 34, 3, 29, 6)
    d.line(LEMON, 29, 5, 34, 2)
    d.poly(NAVY, 33, 1, 36, 0, 39, 2, 42, 8, 42, 13, 40, 14, 37, 12, 34, 7)
    d.poly(BLUE, 34, 2, 36, 1, 38, 3, 41, 9, 41, 12, 38, 10, 35, 5, edge=None)
    d.line(ICE, 35, 2, 37, 3, 38, 5)
    d.line(DENIM, 36, 7, 39, 6)
    d.dot(WHITE, 36, 4, 40, 9)


def chime(d):
    d.line(INK, 7, 0, 7, 9)
    d.oval(5, 4, 9, 8, CORAL)
    d.dot(BUTTER, 6, 5)
    # Translucent glass, solid catches of light, and a little painted goldfish.
    d.poly((158, 221, 225, 174), 0, 19, 0, 13, 2, 9, 5, 7, 10, 7, 13, 9,
           15, 13, 15, 19, 13, 21, 2, 21)
    d.line(BLUE, 11, 9, 13, 11, 14, 14, 14, 18)
    d.line(ICE, 1, 16, 1, 13, 4, 9, 8, 8)
    d.line(WHITE, 3, 13, 4, 11, 6, 10)
    d.dot(WHITE, 3, 15, 11, 11, 13, 16)
    d.mark(4, 12, {'r': RUSSET, 'o': CORAL, 'y': GOLD, 'k': INK}, (
        '.......o.', '..oo..oo.', '.oyoorr..', 'okoor..o.', '.rrr....o'))
    d.oval(0, 18, 15, 22, (121, 184, 206, 180))
    d.line(ICE, 2, 20, 4, 21, 10, 21)
    d.line(INK, 7, 19, 7, 32)
    d.oval(5, 21, 9, 25, GOLD)
    d.dot(LEMON, 6, 22, 7, 22)
    d.poly(MILK, 4, 29, 10, 28, 12, 36, 10, 45, 4, 46, 6, 37)
    d.line(FLAX, 9, 30, 11, 36, 9, 44)
    d.dot(CORAL, 7, 30, 8, 30, 8, 32)
    d.line(GOLD, 7, 34, 9, 34)
    d.line(TEAL, 6, 40, 8, 39, 10, 37)
    d.line(SEA, 6, 42, 9, 40)
    d.line(TEAL, 6, 44, 9, 42)


FIR, LEAF, APPLE, LIME, BUD = '#32604e', '#4d8a53', '#7eab4f', '#b1d063', '#dae981'


def plant(d):
    # Footed terracotta planter with a cream slip band and painted waves.
    d.oval(6, 34, 27, 40, CEDAR)
    d.line(SUN, 8, 37, 11, 38, 19, 38)
    d.poly(CEDAR, 5, 23, 28, 23, 25, 35, 22, 38, 11, 38, 8, 35)
    d.poly(CORAL, 7, 25, 24, 25, 22, 35, 19, 37, 11, 37, 9, 34, edge=None)
    d.line(PEACH, 9, 28, 10, 34, 12, 36)
    d.poly(FLAX, 8, 29, 25, 29, 24, 33, 9, 33, edge=None)
    d.line(MILK, 9, 30, 18, 30)
    for x in (10, 15, 20):
        d.line(TEAL, x, 32, x+2, 30, x+4, 32)
    d.rect(4, 22, 29, 28, CEDAR, INK, 2)
    d.line(PEACH, 6, 26, 20, 26)
    d.oval(4, 21, 29, 26, CORAL)
    d.oval(6, 22, 27, 25, PLUM, None)
    for x, y in ((5, 10), (14, 5), (27, 9), (6, 20), (29, 18)):
        d.line(INK, 16, 24, x, y)
        d.line(LEAF, 17, 24, x+1, y)
    # Each leaf has a sunlit upper lobe, a darker underside and a central vein.
    def leaf(x, y, sx, sy, shade, face, vein):
        def point(i, j):
            return (x+round(sx*i/12), y+round(sy*j/10))
        d.poly(shade, *point(0, 0), *point(0, 5), *point(3, 8), *point(7, 10),
               *point(11, 10), *point(12, 7), *point(10, 3), *point(6, 1))
        d.poly(face, *point(1, 1), *point(6, 2), *point(9, 4), *point(11, 7),
               *point(10, 8), *point(6, 6), *point(2, 4), edge=None)
        d.line(vein, *point(2, 2), *point(6, 5), *point(9, 8))
        d.line(face, *point(4, 6), *point(4, 4), *point(6, 3))
    leaf(13, 0, 6, 13, FIR, LEAF, LIME)
    leaf(30, 3, -12, 11, FIR, APPLE, LIME)
    leaf(2, 4, 13, 11, LEAF, APPLE, BUD)
    leaf(33, 13, -13, 8, FIR, LEAF, LIME)
    leaf(0, 15, 12, 8, FIR, LEAF, LIME)
    leaf(19, 7, -8, 11, LEAF, LIME, BUD)
    leaf(25, 13, -9, 10, LEAF, APPLE, BUD)
    leaf(5, 12, 11, 9, LEAF, LIME, BUD)
    leaf(29, 26, -11, -7, FIR, LEAF, APPLE)
    leaf(9, 26, 9, -8, FIR, APPLE, LIME)
    d.line(BUD, 5, 6, 8, 7)
    d.line(BUD, 24, 8, 27, 6)
    d.dot(BUD, 8, 16, 10, 17, 17, 10, 21, 17, 12, 23)
    d.dot(LIME, 28, 16, 29, 16, 25, 23, 23, 22, 4, 18, 6, 19)
    d.dot(PINK, 7, 26, 8, 26, 10, 34)


def cane_back(d):
    # Woven cane with alternating over/under crossings and open diamonds.
    d.oval(4, 0, 57, 52, CEDAR)
    d.oval(5, 1, 55, 50, HONEY, None)
    d.arc(SUN, (5, 1, 56, 49), 156, 323)
    d.arc(BUTTER, (6, 2, 55, 50), 190, 261)
    d.oval(8, 4, 53, 48, OAK, BARK)
    d.oval(10, 6, 51, 46, INK)
    warp = (BARK, HONEY, SUN, HONEY, CEDAR)
    weft = (BARK, OAK, HONEY, OAK, CEDAR)
    for y in range(7, 39):
        for x in range(11, 51):
            if (x-30.5)**2+(y-26)**2 > 19.5**2:
                continue
            a, b = (x+y) % 10, (x-y) % 10
            if a < 5 and (b >= 5 or ((x+y)//10 + (x-y)//10) % 2):
                color = warp[a]
            elif b < 5:
                color = weft[b]
            else:
                color = (0, 0, 0, 0)
            d.dot(color, x, y)
    for x in (26, 28, 30, 32, 34):
        d.line(CEDAR, x, 1, x+1, 5)
        d.line(BUTTER, x-1, 2, x, 4)
    for x, y, s in ((10, 11, 1), (8, 14, 1), (51, 11, -1), (53, 14, -1)):
        d.line(BARK, x, y, x+4*s, y+3)
        d.line(SUN, x, y+1, x+4*s, y+4)


def chair(d):
    for x, s in ((12, -1), (49, 1)):
        d.poly(CEDAR, x, 41, x-6*s, 41, x-7*s, 61, x-3*s, 61)
        d.line(OAK, x-3*s, 52, x-4*s, 59)
        d.poly(HONEY, x-3, 45, x+3, 45, x+4*s+2, 66, x+4*s+1, 67,
               x+4*s-2, 67, x+4*s-3, 65)
        d.line(CEDAR, x+2, 50, x+4*s+1, 65)
        d.line(SUN, x-2, 52, x+4*s-2, 64)
        for y in (62, 64):
            d.line(BARK, x+3*s-2, y, x+3*s+1, y)
    d.poly(CEDAR, 10, 53, 25, 56, 36, 56, 51, 53, 51, 57, 36, 60,
           25, 60, 10, 57)
    d.line(SUN, 12, 55, 25, 57, 36, 57, 49, 55)
    cane_back(d)
    d.rect(5, 39, 56, 54, CEDAR, INK, 7)
    d.line(HONEY, 8, 50, 15, 52, 46, 52, 53, 50)
    for x in range(16, 45, 4):
        d.line(SUN, x, 53, x+1, 51)
        d.dot(BARK, x+1, 53)
    # A plump linen cushion with sea-green ticking on the two gussets.
    d.rect(6, 30, 55, 50, SAND, INK, 9)
    d.rect(7, 31, 54, 47, FLAX, r=7)
    d.rect(8, 31, 52, 44, MILK, r=7)
    d.line(WHITE, 12, 35, 16, 32, 42, 32)
    for x, s in ((16, -1), (45, 1)):
        for dx, c in ((0, TEAL), (-3, SEA)):
            a = x+dx*s
            d.line(c, a, 32, a+3*s, 39, a+3*s, 43, a+s, 47)
        d.line(SAND, x-8*s, 38, x-6*s, 39, x-4*s, 38)
        d.dot(WHITE, x-6*s, 40)
    d.line(CLAY, 10, 42, 15, 45, 46, 45, 51, 42)
    d.line(WHITE, 12, 42, 17, 44, 40, 44)
    d.line(MILK, 16, 46, 39, 46)
    d.line(CLAY, 19, 49, 44, 49, 48, 48)
    # Steam-bent arms with wrapped joints.
    for right in (False, True):
        def side(*path):
            return tuple(61-v if right and not i % 2 else v for i, v in enumerate(path))
        d.poly(CEDAR, *side(6, 22, 10, 24, 9, 28, 6, 31, 6, 36, 13, 44,
                             14, 49, 9, 50, 7, 45, 2, 40, 0, 35, 0, 29, 2, 25))
        d.poly(HONEY, *side(6, 23, 9, 24, 5, 30, 5, 36, 10, 43, 11, 47,
                            9, 45, 3, 38, 1, 34, 1, 29, 3, 25), edge=None)
        d.line(SUN, *side(8, 25, 6, 25, 3, 28, 2, 32, 3, 36, 6, 40))
        d.line(BUTTER, *side(2, 30, 4, 26, 6, 25))
        for y in (32, 34):
            d.line(BARK, *side(1, y, 5, y-1))
        x = 51 if right else 10
        d.oval(x-4, 40, x+4, 48, OAK)
        d.oval(x-3, 41, x+3, 47, HONEY, CEDAR)
        d.line(BUTTER, x-2, 44, x-1, 42, x+1, 42)
        d.line(CEDAR, x, 44, x+1, 44, x+1, 45, x, 46)


# The main drawing and a possible light switch share the same coordinates.
SPRITES = {
    'piano': (102, 82, piano),
    'sofa': (126, 66, sofa),
    'floor_lamp': (32, 87, floor_lamp),
    'floor_lamp_on': (32, 87, lambda d: floor_lamp(d, True)),
    'desk': (134, 56, desk),
    'desk_lamp': (29, 32, desk_lamp),
    'desk_lamp_on': (29, 32, lambda d: desk_lamp(d, True)),
    'book': (30, 15, book),
    'journal': (23, 14, journal),
    'bed': (110, 82, bed),
    'whale': (31, 21, whale),
    'telescope': (43, 56, telescope),
    'counter': (140, 70, counter),
    'table': (113, 54, table),
    'tea': (48, 24, tea),
    'plate': (32, 13, plate),
    'chair': (62, 68, chair),
    'chime': (16, 47, chime),
    'plant': (34, 41, plant),
}


def render(w, h, draw):
    d = Canvas(w, h)
    draw(d)
    # Restore any exposed outlines crossed by the grain or embroidery.
    mask = Image.new('L', (w+2, h+2))
    mask.paste(d.im.getchannel('A'), (1, 1))
    a = mask.load()
    for y in range(1, h+1):
        for x in range(1, w+1):
            if a[x, y] and not all((a[x-1, y], a[x+1, y], a[x, y-1], a[x, y+1])):
                d.dot(INK, x-1, y-1)
    return d.im


def main():
    images = {name: render(*spec) for name, spec in SPRITES.items()}
    for lamp in ('floor_lamp', 'desk_lamp'):
        off, on = images[lamp], images[lamp + '_on']
        assert off.getchannel('A').tobytes() == on.getchannel('A').tobytes(), lamp
        assert off.tobytes() != on.tobytes(), lamp
    for item, height in (('desk', 40), ('table', 38)):
        im = images[item]
        assert im.getpixel((im.width//2, im.height-height)) == (80, 56, 66, 255), item
    DEST.mkdir(parents=True, exist_ok=True)
    for name, im in images.items():
        w, h, _ = SPRITES[name]
        path = DEST / (name + '.png')
        im.save(path, format='PNG', optimize=True)
        with Image.open(path) as check:
            assert check.format == 'PNG' and check.mode == 'RGBA', name
            assert check.size == (w, h), name
            alpha = check.getchannel('A')
            assert alpha.getextrema() == (0, 255), name
            assert alpha.getbbox() == (0, 0, w, h), name
            assert check.tobytes() == im.tobytes(), name
            print(f'{path.name:20} {w:3}x{h:<2}  {check.mode}  OK')


if __name__ == '__main__':
    main()
