"""Draw the empty seaside interiors used by the harbor's read-only view.

Run with Python, Pillow and numpy. The 680 × 383 paint grid is one half
of the room-coordinate grid. The renderer supplies every movable object,
facility and occupant. Even the kitchen casement is a separate sprite.
"""
from math import cos, sin, pi, hypot
from pathlib import Path
from random import Random

import numpy as np
from PIL import Image, ImageDraw, ImageColor, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'plugin/workbenches/ema-friends/ui'
SHORE = ROOT / 'EMA-concepts/19-Summer-B-lane.jpg'
W, H = 680, 383
SIZE = (W, H)
BORDER = '#392936'
METAL = '#7b5240'
PALE = '#ffdc8c'
Y, X = np.ogrid[0:H, 0:W]
R = Image.Resampling


def rgb(color):
    return ImageColor.getrgb(color) if isinstance(color, str) else color


def shade(color, amount):
    return tuple(max(0, min(255, int(c+amount))) for c in rgb(color))


def blend(a, b, t):
    return tuple(round(v+(w-v)*t) for v, w in zip(rgb(a), rgb(b)))


def beam(a, b, thickness):
    """Four corners of a timber of uniform width, even when inclined."""
    x, y = a
    u, v = b
    k = thickness * .5 / hypot(v-y, u-x)
    dx, dy = -(v-y)*k, (u-x)*k
    return [(round(p+i*dx), round(q+i*dy)) for (p, q), i in ((a, -1), (b, -1), (b, 1), (a, 1))]


def horizon():
    # Narrow crop of an existing concept painting. Neither the street nor
    # the illustration's people or controls belong to the ocean view.
    return Image.open(SHORE).convert('RGB').crop((1756, 188, 2576, 912))


def wash(img, masks):
    surface = np.asarray(img, dtype=np.float32)
    for color, mask in masks:
        t = np.clip(mask, 0, 1)[:, :, None]
        surface += (np.array(rgb(color))-surface)*t
    return Image.fromarray(surface.clip(0, 255).astype('uint8'))


def mask(points, blur=0):
    im = Image.new('L', SIZE)
    ImageDraw.Draw(im).polygon(points, 255)
    if blur:
        im = im.filter(ImageFilter.GaussianBlur(blur))
    return np.asarray(im, dtype=np.float32) / 255


def pool(x, y, rx, ry):
    return np.exp(-((X-x)/rx)**2-((Y-y)/ry)**2)


class Room:
    def __init__(self, seed):
        self.rng = Random(seed)
        self.im = Image.new('RGB', SIZE, BORDER)
        self.p = ImageDraw.Draw(self.im)
        self.pick = self.rng.choice
        self.n = self.rng.randint

    def line(self, pts, color, width=1):
        self.p.line(pts, color, width)

    def box(self, x, y, w, h, color, edge=None):
        self.p.rectangle((x, y, x+w-1, y+h-1), color, edge)

    def oval(self, x, y, rx, ry, color, edge=None):
        self.p.ellipse((x-rx, y-ry, x+rx, y+ry), color, edge)

    def wood(self, a, b, width, color, edge=BORDER):
        """Planed face, irregular grain, chamfer and shadow pocket."""
        poly = beam(a, b, width)
        self.p.polygon(poly, color, edge)
        u, v = b[0]-a[0], b[1]-a[1]
        length = hypot(u, v)
        ux, uy = u/length, v/length

        def point(x, y):
            return round(a[0]+ux*x-uy*y), round(a[1]+uy*x+ux*y)

        for i in range(int(length*width/56)):
            y = self.n(2, width-2)-width/2
            x = self.rng.random()*(length-3)+1
            z = min(x+self.n(2, 29), length-1)
            self.line([point(x, y), point(z, y)], shade(color, self.pick([-12, -7, -4, 4, 9])))
        for k, amount in [(1, 19), (2, 5), (width-2, -10), (width-1, -21)]:
            self.line([point(1, k-width/2), point(length-1, k-width/2)], shade(color, amount))

    def rivet(self, x, y, brass=False):
        self.oval(x, y, 2, 2, METAL if brass else '#3d3035', '#422d32')
        self.box(x-1, y-1, 3, 2, '#be8351' if brass else '#776058')
        self.box(x-1, y-1, 2, 1, PALE if brass else '#ac8b77')

    def pine(self, x1, y1, x2, y2, color, step, vertical=False):
        """Tongue-and-groove siding."""
        start, end = (x1, x2) if vertical else (y1, y2)
        low, high = (y1, y2) if vertical else (x1, x2)
        for q in range(start, end, step):
            base = shade(color, self.n(-9, 9))
            a = (q, low) if vertical else (low, q)
            b = (q, high) if vertical else (high, q)
            self.wood(a, b, step, base, shade(base, -37))

    def finish(self, name, lighting):
        image = wash(self.im, lighting)
        # Keep broad pools of light and shadow, but retain the grain at 2×.
        pixels = np.asarray(image).astype(np.float32)
        grain = np.random.default_rng(514).normal(0, 2.4, SIZE[::-1])
        pixels += grain[:, :, None]
        image = Image.fromarray(pixels.clip(0, 255).astype('uint8'))
        image = image.resize((W*3, H*3), R.NEAREST).resize((1920, 1080), R.LANCZOS)
        image.save(OUT / f'town-{name}.webp', quality=95, method=6)

    def planks(self, y0, color, width):
        y = y0
        while y < H:
            a = (y-y0)/(H-y0)
            h = round(width*(.79+a*.65))
            x = -self.n(40, 218)
            while x < W:
                length = self.n(137, 231)
                c = shade(color, self.n(-10, 9))
                self.wood((x, y+h/2), (x+length, y+h/2), h, c, shade(c, -44))
                for i in (x+4, x+length-4):
                    for j in (y+4, y+h-4):
                        self.p.point((i, j), shade(c, -46))
                        self.p.point((i, j+1), shade(c, 18))
                if self.n(0, 2) != 0:
                    k, m = x+self.n(15, length-15), y+self.n(6, h-6)
                    self.oval(k, m, 8, 2, c, shade(c, -11))
                    self.oval(k, m, 4, 1, shade(c, -18))
                    self.line([(k-17, m+1), (k-10, m), (k-3, m)], shade(c, -17))
                x += length
            y += h

    def pennants(self, a, b, count, slack=10):
        def knot(t):
            return (round(a[0]+t*(b[0]-a[0])),
                    round(a[1]+t*(b[1]-a[1])+4*slack*t*(1-t)))
        self.line([knot(i/40) for i in range(41)], '#553a36', 2)
        self.line([knot(i/40) for i in range(41)], '#e4b46f')
        colors = ['#398291', '#e5a752', '#bb5450', '#eee4bd', '#579887']
        for i in range(count):
            left = knot((i+.21)/count)
            right = knot((i+.83)/count)
            mid = knot((i+.5)/count)
            tip = (mid[0]+self.n(-2, 2), mid[1]+self.n(12, 18))
            color = colors[i % len(colors)]
            self.p.polygon([left, tip, right], color, '#734537')
            self.line([(left[0]+2, left[1]+2), (tip[0], tip[1]-3)], shade(color, 28))
            if i % 3 == 2:
                self.line([(left[0]+4, mid[1]+5), (right[0]-4, mid[1]+5)], '#f7dfae', 2)
            else:
                self.oval(mid[0], mid[1]+5, 1, 1, '#ffe5ba')

    def port(self, x, y):
        # Concentric bevels create a deep, ship-like oculus.
        for r, c in [(65, '#5a342c'), (64, '#986040'), (62, '#e2aa61'),
                     (60, '#8d522e'), (57, '#4e3330'), (55, '#ba7640'), (54, '#3f3134')]:
            self.oval(x, y, r, r, c)
        sea = horizon().crop((0, 201, 465, 719)).resize((103, 103), R.LANCZOS)
        alpha = Image.new('L', sea.size)
        ImageDraw.Draw(alpha).ellipse((0, 0, 102, 102), 255)
        self.im.paste(sea, (x-51, y-51), alpha)
        self.wood((x-53, y-3), (x+54, y-3), 6, '#8b563c')
        self.wood((x, y-54), (x, y+54), 8, '#875637')
        for i in range(12):
            a = pi*i/6
            self.rivet(x+round(60*cos(a)), y+round(60*sin(a)), True)
        self.p.arc((x-52, y-52, x+52, y+52), 10, 139, '#ffdd94', width=2)

    def rug(self):
        # A woven compass, foreshortened on the planks.
        a = Image.new('RGB', (330, 202), '#427476')
        d = ImageDraw.Draw(a)
        for i in range(8800):
            x, y = self.n(1, 329), self.n(1, 201)
            d.point((x, y), shade('#427476', self.n(-9, 12)))
        for i, c in [(0, '#503842'), (1, '#c67b55'), (3, '#f7c684'),
                     (6, '#304b54'), (13, '#325362'), (15, '#dab779'), (17, '#326061')]:
            d.rectangle((i, i, 329-i, 201-i), outline=c, width=2)
        for side in [True, False]:
            for step in [9, 191] if side else [9, 319]:
                for q in range(17, (318 if side else 190), 13):
                    x, y = (q, step) if side else (step, q)
                    d.polygon([(x-4, y), (x, y-3), (x+4, y), (x, y+3)], '#eec287')
        for r, color, width in [(68, '#325e65', 7), (64, '#e7c793', 2), (55, '#325e65', 2)]:
            d.ellipse((165-r, 101-r, 165+r, 101+r), outline=color, width=width)
        for n in range(8):
            k = n*pi/4
            def ray(r, theta=0):
                return round(165+r*cos(k+theta)), round(101+r*sin(k+theta))
            tip = ray(76 if n % 2 == 0 else 46)
            d.polygon([(165, 101), tip, ray(20, .39)], '#c28158')
            d.polygon([(165, 101), tip, ray(20, -.39)], '#ffdf9f')
        for x in (54, 276):
            for y in (57, 101, 145):
                d.polygon([(x, y-12), (x+3, y-3), (x+12, y), (x+3, y+3),
                           (x, y+12), (x-3, y+3), (x-12, y), (x-3, y-3)], '#f6c887')
                d.ellipse((x-2, y-2, x+2, y+2), '#874d40')
        for y in range(255, 344):
            w = round(168+(y-255)*.59)
            sy = round((y-255)/89*201)
            l = a.crop((0, sy, a.width, sy+1)).resize((2*w, 1), R.NEAREST)
            self.im.paste(l, (340-w, y))
            if y % 2:
                for i in [-1, 1]:
                    x = 340+i*w
                    self.line([(x+i, y), (x+i*self.n(6, 12), y)], self.pick(['#cc9f6e', '#f2d6a0']))

    def attic(self):
        self.pine(-4, -9, W+1, 188, '#b6784e', 15, True)
        self.planks(173, '#bf8255', 17)
        self.rug()
        # Recessed panelled knee walls.
        for x in range(45, 645, 78):
            self.box(x, 139, 78, 37, '#835335', '#543630')
            self.box(x+3, 142, 71, 29, '#c28650', '#e2a664')
            self.box(x+6, 145, 65, 22, '#915937', '#563531')
            self.box(x+8, 147, 61, 18, '#ae6d48')
            for _ in range(36):
                u, v = x+self.n(9, 56), self.n(147, 164)
                self.line([(u, v), (u+self.n(2, 10), v)], shade('#ae6d48', self.n(-10, 13)))
        for y, w in [(139, 11), (175, 9)]:
            self.wood((0, y), (W, y), w, '#865237')
        self.port(340, 75)
        for mirror in (0, 1):
            def xy(x, y):
                return (W-x if mirror else x, y)
            for x in (84, 240):
                start = 107 if x == 84 else 28
                self.wood(xy(x, start), xy(x, 177), 14, '#653d30')
                self.wood(xy(x, start), xy(x, 167), 7, '#8c5538')
                self.rivet(*xy(x, 143), True)
            ends = sorted([xy(240, 63), xy(65, 138)])
            self.pennants(*ends, 8, 22)
            self.rivet(*xy(240, 63), True)
            # Eaves and side panels. The sloping rafters run in perspective.
            self.p.polygon([xy(0, 169), xy(85, 108), xy(85, 177), xy(0, 305)], '#784632', '#412e31')
            for j in range(5):
                h = j*14
                self.wood(xy(0, 196+22*j), xy(85, 121+h), 8, '#93623f')
            self.wood(xy(-10, 320), xy(85, 179), 14, '#6e4833')
            self.wood(xy(38, 153), xy(38, 246), 11, '#60392c')
            self.rivet(*xy(38, 235))
            self.rivet(*xy(38, 170))
            self.wood(xy(85, 108), xy(85, 179), 9, '#8e5735')
            self.p.polygon([xy(0, 177), xy(318, -20), xy(0, -20)], '#432c2d')
            for j in range(14):
                self.wood(xy(-12, 166-j*15), xy(300, -26-j*15), 13, '#6f4936')
            for x in (27, 103, 185):
                y = round(165-x*.62)
                self.wood(xy(x-8, -12), xy(x, y), 16, '#603b31')
                self.wood(xy(x-10, -12), xy(x-2, y), 8, '#7a4d37')
                self.rivet(*xy(x, y-16))
            for u, width, c in [(1, 22, '#60392e'), (4, 10, '#92583a'), (11, 4, '#c68654')]:
                self.wood(xy(-15, 176+u), xy(277, -6+u), width, c)
            self.wood(xy(44, 151), xy(98, 119), 18, '#7e4934')
            for x, y in [(60, 141), (84, 127), (236, 31)]:
                self.rivet(*xy(x, y), True)
        # Brass stars inlaid in the upright beams.
        for x in [240, 440]:
            for y in [42, 52]:
                self.p.polygon([(x, y-4), (x+3, y), (x, y+4), (x-3, y)],
                               '#e8bd77', '#573629')
                self.oval(x, y, 1, 1, '#b86731')
        # A shallow trim ledge below the window, wide enough for the lamp.
        self.wood((239, 186), (441, 186), 14, '#935f3e')
        self.wood((234, 179), (446, 179), 11, '#dfa367')
        for x in (242, 438):
            self.rivet(x, 188, True)
        # Near edge of the cutaway.
        for x, d in [(-20, 1), (700, -1)]:
            self.wood((x, 344), (x+d*168, 384), 10, '#493130')
            for k in range(6):
                u = x+d*(8+k*28)
                self.wood((u, 350+k*7), (u, 397), 21, '#704331')
            self.wood((x, 342), (x+d*168, 382), 15, '#906047')
            self.wood((x, 341), (x+d*168, 381), 6, '#a46a43')
            for k in [2, 4]:
                self.rivet(x+d*(8+k*28), 343+7*k)
        # Afternoon bounces through the oculus onto the rear floorboards.
        glint = (((X-293+.49*(Y-250))/88)**2+((Y-255)/59)**2 < 1)
        cross = (abs(X-292+.49*(Y-250))<5) | (abs(Y-253)<4)
        light = Image.fromarray((glint & ~cross).astype('uint8')*255)
        light = np.asarray(light.filter(ImageFilter.GaussianBlur(1.5)))/255
        self.finish('attic', [
            ('#231c33', np.clip((abs(X-340)-160)*.0031, 0, .52)),
            ('#251a2b', .48*np.clip((65-Y)/65, 0, 1)),
            ('#422637', .44*np.exp(-abs(Y-181)/11)),
            ('#291d30', .27*np.exp(-abs(abs(X-340)*.62-27-Y)/10)*(Y<170)),
            ('#291d30', .31*pool(46, 252, 89, 129)),
            ('#291d30', .31*pool(634, 252, 89, 129)),
            ('#ffd682', .24*pool(335, 92, 165, 154)),
            ('#ffe097', .29*pool(322, 255, 178, 97)),
            ('#fff2b6', .29*light),
            ('#221d39', .45*np.clip((Y-321)/59, 0, 1))
        ])

    def ceramic(self, x, y, width, height, color, seam):
        self.box(x, y, width, height, color, seam)
        self.line([(x+1, y+height-3), (x+1, y+1), (x+width-3, y+1)], shade(color, 21))
        self.line([(x+2, y+height-2), (x+width-2, y+height-2), (x+width-2, y+2)], shade(color, -15))
        for i in range(11):
            a, b = self.n(3, width-5), self.n(3, height-4)
            self.line([(x+a, y+b), (x+a+self.n(0, 2), y+b)], shade(color, self.n(-17, 12)))

    def tiles(self):
        for i in range(24):
            x = 70+19*i
            for j in range(9):
                y = 63+j*18
                self.ceramic(x, y, 20, 19, shade('#e8d6b7', self.n(-7, 8)), '#ab8a6c')
                if j == 3 or (i+j) % 8 == 2:
                    self.p.polygon([(x+9, y+3), (x+15, y+9), (x+9, y+15), (x+3, y+9)],
                                   '#739888', '#60807d')
                    self.oval(x+9, y+9, 2, 2, '#fad397')
                    for u, v in [(-4, 0), (4, 0), (0, 4), (0, -4)]:
                        self.oval(x+9+u, y+9+v, 1, 1, '#ebddaa')
        for y in (78, 156, 211):
            self.box(69, y, 456, 8, '#8cb6a8', '#42616a')
            self.line([(69, y+1), (525, y+1)], '#d4dcc3')
            self.line([(69, y+6), (525, y+6)], '#559287')
            for x in range(70, 525, 19):
                self.line([(x, y+1), (x, y+6)], '#5b817b')
                self.line([(x+1, y+2), (x+1, y+5)], '#a8c3ad')

    def kitchen_floor(self):
        # A larger, perspective grid of hand-glazed tiles, alternating in
        # cool celery and ripe cream. Match the anchored edge to the deck.
        y = 219
        row = 0
        while y < H:
            dy = y-219
            h = round(16.5+dy*.055)
            f = lambda x: (round(300+(x-300)*(1+dy*.0016)), y)
            g = lambda x: (round(300+(x-300)*(1+(dy+h)*.0016)), y+h)
            for i in range(-10, 10):
                x = 300+i*27
                a, b, c, d = f(x), f(x+27), g(x+27), g(x)
                color = shade(['#e9d5af', '#95b9a9'][(row+i) % 2], self.n(-5, 4))
                self.p.polygon([a, b, c, d], color, '#8d7963')
                self.line([(d[0]+1, d[1]-2), (a[0]+1, a[1]+1), (b[0]-2, b[1]+1)], shade(color, 22))
                self.line([(b[0]-1, b[1]+2), (c[0]-1, c[1]-1), (d[0]+2, d[1]-1)], shade(color, -16))
                for k in range(14):
                    z = self.n(2, h-3)
                    m = round(a[0]+(d[0]-a[0])*z/h)+self.n(3, b[0]-a[0]-7)
                    self.line([(m, y+z), (m+self.n(0, 3), y+z)], shade(color, self.n(-14, 11)))
            row += 1
            y += h

    def shelf(self):
        # Part of the masonry. No cupboards, utensils or food baked in.
        self.p.polygon([(200, 163), (398, 163), (404, 211), (192, 211)], '#69978d', '#446966')
        for i in range(17):
            x = 194+12*i
            for j in (185, 197, 209):
                self.ceramic(x, j, 13, 13, shade('#7aa99a', self.n(-8, 8)), '#486d6d')
        self.wood((191, 216), (405, 216), 7, '#724c35')
        for x in (198, 265, 330, 398):
            self.p.polygon([(x-8, 191), (x, 211), (x+7, 191)], '#824c31', '#53352e')
            self.wood((x, 191), (x, 218), 8, '#ad7143')
            self.rivet(x, 197)
        self.wood((192, 189), (405, 189), 9, '#ad6d41')
        self.p.polygon([(200, 165), (397, 165), (405, 187), (191, 187)], '#dbab77', '#553d39')
        for y in (167, 173, 180, 186):
            self.line([(200-int((y-165)*.4), y), (396+int((y-165)*.4), y)], '#c7905c')
        for i in range(132):
            x, y = self.n(202, 380), self.n(166, 185)
            self.line([(x, y), (x+self.n(3, 16), y)], self.pick(['#ecc186', '#cf9763', '#d7a473']))
        self.line([(192, 187), (404, 187)], '#f9ce86')

    def jasmine(self, x0, y0, count, angle):
        """Trailing star jasmine along the fixed edge of the veranda."""
        path = []
        for i in range(count):
            x = round(x0+i*angle+3*sin(i*.7+angle))
            y = y0+5*i
            path.append((x, y))
        self.line(path, '#294448', 2)
        for i, (x, y) in enumerate(path):
            dx = (-1)**i*self.n(4, 11)
            dy = self.n(4, 10)
            a = (x+dx, y+dy)
            b = (x+round(dx*.9), y+2)
            c = (x+round(dx*.25), y+dy-1)
            color = self.pick(['#65995f', '#528864', '#497b58', '#89ad5f'])
            self.p.polygon([(x, y), b, a, c], color, '#294843')
            self.line([(x+1, y+2), (b[0]-1, b[1]+1)], shade(color, 18))
            self.line([(x, y), (x+dx*.7, y+dy*.7)], shade(color, -27))
            if i % 7 == 3:
                for k in range(5):
                    u = x+round(3*cos(2*pi*k/5))
                    v = y+round(3*sin(2*pi*k/5))
                    self.oval(u, v, 2, 2, '#fff6de', '#a592ac')
                self.oval(x, y, 1, 1, '#e2a254')

    def blue_deck(self):
        # The right wall is open to a sheltered veranda. Far water is
        # painted into the sky strip. Nearer waves are individually inked.
        self.im.paste(horizon().resize((205, 181), R.LANCZOS), (482, -12))
        self.box(512, 169, 168, 182, '#4aa8b3')
        for y in range(169, 338):
            c = blend('#609db8', '#37ada9', min((y-169)/70, 1))
            self.line([(516, y), (680, y)], c)
            for i in range(4):
                x, dy = self.n(516, 681), self.n(1, 3)
                w = self.n(2, 13)
                self.box(x, y, w, dy, shade(c, self.pick((-21, -8, 12, 26))))
                if self.n(0, 6) == 0:
                    self.line([(x, y), (x+3, y-1), (x+w, y-1)], '#cbf2dd')
        for k in range(14):
            x, y = self.n(528, 676), self.n(151, 227)
            self.line([(x-3, y), (x+4, y)], '#e4f4e7')
            self.line([(x, y-1), (x, y+2)], '#e0ffff')
        for x in range(507, 688, 31):
            self.wood((x, 201), (x, 270), 9, '#805c49')
            self.rivet(x, 215)
        self.wood((499, 221), (684, 221), 6, '#725245')
        self.wood((499, 201), (684, 201), 11, '#8a5e49')
        self.wood((499, 197), (684, 197), 5, '#cca372')
        for y in range(244, 423, 14):
            self.wood((514, y), (698, y-23), 14, shade('#93715a', self.n(-11, 7)), '#44323a')
            for t in range(3):
                px = 638+t*10
                py = y-round((px-514)/8)
                self.p.point((px, py), '#4d3132')
                self.p.point((px, py+1), '#be8761')
        self.p.polygon([(626, 273), (645, 283), (559, 306), (544, 299)], '#614941')
        for x in (528, 633):
            self.wood((x-3, 13), (x-3, 283), 16, '#4a3632')
            self.wood((x+2, 13), (x+2, 283), 14, '#815c43')
            self.wood((x, 35), (x+27, 21), 9, '#785241')
            self.line([(x+8, 54), (x+8, 281)], '#d1a975')
            self.wood((x-11, 276), (x+10, 276), 14, '#6b4e42')
            self.wood((x-12, 271), (x+11, 271), 5, '#ad7a55')
            self.rivet(x+2, 211)
            self.rivet(x+2, 278)
        self.p.polygon([(506, 0), (690, 0), (690, 13), (516, 87)], '#392d30')
        for y in range(4, 99, 10):
            self.wood((511, y), (688, y-75), 9, '#584039')
        self.wood((511, 99), (697, 20), 16, '#75533c')
        self.wood((511, 104), (697, 25), 5, '#946247')
        for i in range(3):
            self.jasmine(657+i*11, 29-i*6, [10, 17, 24][i], -.8)
        self.jasmine(536, 84, 14, -.35)
        self.jasmine(548, 81, 8, 1.3)

    def wall(self):
        self.kitchen_floor()
        self.tiles()
        self.shelf()
        self.polygon_side()
        self.pine(0, -8, 530, 65, '#6d5140', 11)
        for x in (65, 157, 249, 341, 433):
            self.wood((round(x+(x-290)*.45), -9), (x, 63), 15, '#423133')
        self.wood((0, 59), (530, 59), 17, '#7d5237')
        self.wood((0, 66), (530, 66), 6, '#9a6842')
        for x in (79, 202, 405, 519):
            self.rivet(x, 57, True)
            self.rivet(x+9, 57, True)
        for x in (78, 516):
            self.wood((x, 55), (x, 222), 18, '#744833')
            self.wood((x, 63), (x, 222), 7, '#9a6743')
            self.rivet(x, 85)
            self.rivet(x, 205)
        # The tall pipe behind the freestanding range and its brass bands.
        for w, c in [(18, '#443538'), (15, '#88604a'), (12, '#ba8657'), (6, '#dfb678')]:
            self.line([(146, 158), (146, 64)], c, w)
        self.line([(151, 149), (151, 64)], '#915c3a', 2)
        for y in (65, 107, 147):
            self.box(135, y, 23, 8, '#91603d', '#513934')
            self.box(136, y+1, 21, 2, '#e5b86a')
            self.rivet(146, y+4, True)
        for x in (110, 484):
            self.rivet(x, 211)
        # Lattice vents in the upper row.
        for x in (185, 413):
            self.box(x-2, 83, 43, 25, '#63534a', '#432f33')
            self.box(x, 85, 39, 21, '#b0896b', '#eac490')
            for y in (87, 91, 95, 99, 103):
                self.box(x+2, y, 35, 2, '#513c37')
                self.box(x+3, y+2, 34, 1, '#e1b482')

    def polygon_side(self):
        # Oblique, shadowed end wall with a deep-blue panel of sea glass.
        self.p.polygon([(0, 29), (73, 60), (73, 221), (0, 364)], '#573e37')
        self.p.polygon([(0, 44), (70, 66), (70, 177), (0, 250)], '#63928d', BORDER)
        for x in range(0, 74, 12):
            self.wood((x, 37+round(x*.38)), (x, 345-round(x*1.6)), 4, '#976649')
        for a, b in [(235, 174), (212, 161), (183, 145), (150, 127), (115, 105), (78, 85)]:
            self.wood((0, a), (70, b), 4, '#aa7c52')
        self.wood((0, 244), (74, 177), 14, '#8e5b3a')
        self.wood((0, 279), (74, 194), 8, '#82563c')
        self.wood((-4, 363), (75, 217), 15, '#84563c')

    def kitchen(self):
        self.wall()
        wall = self.im.copy()
        self.blue_deck()
        cut = Image.new('L', SIZE)
        ImageDraw.Draw(cut).polygon([(0, 0), (516, 0), (516, 220), (610, 383), (0, 383)], 255)
        self.im.paste(wall, mask=cut)
        self.wood((516, 0), (516, 234), 20, '#563c36')
        self.wood((518, 2), (518, 232), 10, '#77543b')
        self.wood((515, 220), (612, 389), 20, '#7c5336')
        self.wood((518, 219), (618, 390), 8, '#a16c44')
        # Wooden head trim and blue split cotton beneath it.
        self.wood((452, 56), (510, 105), 13, '#553931')
        self.wood((451, 59), (509, 108), 8, '#91593a')
        self.rivet(460, 65, True)
        self.rivet(504, 102, True)
        self.line([(242, 64), (376, 64)], '#493737', 5)
        self.line([(242, 63), (376, 63)], '#d7a265', 2)
        for x in (242, 376):
            self.oval(x, 63, 4, 4, '#c4874f', '#623e30')
            self.rivet(x, 62, True)
        for i in range(6):
            x = 248+i*21
            self.box(x+5, 61, 6, 12, '#557986', '#335268')
            y = 83+self.n(0, 3)
            self.p.polygon([(x+3, 69), (x+21, 69), (x+20, y), (x, y+1)], '#4f808d', '#3a4e63')
            self.line([(x+4, 70), (x+2, y)], '#80abb3', 2)
            self.line([(x+3, y-2), (x+18, y-2)], '#dfc598')
            self.line([(x+8, 71), (x+7, y-4)], '#63919e')
        # Trim at the cut edge of the room.
        self.wood((0, 377), (604, 377), 24, '#643f35')
        self.wood((0, 365), (594, 365), 8, '#a9764b')
        self.line([(2, 362), (592, 362)], '#d9a369', 2)
        # Soft directional light on the tiles and the shaded corner.
        floor = mask([(82, 223), (502, 223), (585, 359), (11, 359)], 1)
        arc = mask([(548, 241), (606, 309), (301, 383), (206, 335)], 2)*floor
        beam_light = mask([(241, 228), (326, 228), (283, 293), (179, 293)], 1.6)
        self.finish('kitchen', [
            ('#392533', .39*pool(190, 4, 470, 70)),
            ('#352737', .44*np.clip((102-X)/64, 0, 1)),
            ('#362236', .35*np.exp(-abs(Y-223)/11)*(X<518)),
            ('#291e35', .35*pool(673, 355, 87, 90)),
            ('#302031', .22*pool(316, 197, 127, 14)),
            ('#27202e', .31*pool(39, 52, 182, 78)),
            ('#27202e', .24*pool(53, 213, 67, 151)),
            ('#2c2432', .22*np.exp(-abs(Y-67)/8)*(X<517)),
            ('#362236', .34*pool(537, 26, 120, 78)),
            ('#211d34', .33*np.clip((Y-348)/33, 0, 1)),
            ('#ffe59a', .20*pool(315, 150, 147, 135)),
            ('#fff0ad', .37*arc),
            ('#ffebb1', .30*beam_light),
            ('#fff2c2', .22*pool(474, 316, 112, 73))
        ])


if __name__ == '__main__':
    Room(222).attic()
    Room(709).kitchen()
