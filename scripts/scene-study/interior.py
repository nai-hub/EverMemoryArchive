"""Red-tile study, cut away at the garden sill. Original offline pixel art.

All coordinates are in the garden's world space. Keep the whole registration
rectangle on each plane so switching the lamp never shifts the furniture.
"""
from math import cos, sin, pi, exp
from random import Random

from PIL import Image, ImageChops, ImageDraw


SIZE = (882, 873)
INK, BARK, OAK, HONEY, GLINT = '#352331', '#613632', '#a45b39', '#dc9452', '#ffdc87'


def _xy(x, y):
    return round((x - 154) * 3), round((y - 40) * 3)


class _Paint:
    def __init__(self, seed):
        self.im = Image.new('RGBA', SIZE)
        self.draw = ImageDraw.Draw(self.im)
        self.r = Random(seed)

    def box(self, x, y, u, v, color, edge=None, radius=0):
        bounds = _xy(x, y), _xy(u, v)
        self.draw.rounded_rectangle(bounds, round(radius*3), color, edge, width=3)

    def oval(self, x, y, w, h, color, edge=None):
        self.draw.ellipse((_xy(x-w, y-h), _xy(x+w, y+h)), color, edge, width=2)

    def poly(self, color, *points, edge=None):
        self.draw.polygon([_xy(*p) for p in points], color, edge, width=3)

    def line(self, color, *points, width=1):
        self.draw.line([_xy(*p) for p in points], color, round(width*3))

    def plank(self, x, y, u, v, face=OAK, light=HONEY, edge=BARK):
        """Bevels, split grain and reflected light follow the long axis."""
        self.box(x, y, u, v, face, edge)
        self.line(light, (x+1, v-1), (x+1, y+1), (u-1, y+1), width=.7)
        vertical = v-y > u-x
        length, breadth = sorted((v-y, u-x), reverse=True)
        for _ in range(round(length*breadth/27)):
            a = self.r.uniform(2, length-3)
            b = self.r.uniform(1.7, breadth-1.6)
            c = min(length-1, a+self.r.uniform(2, 15))
            drift = self.r.choice((0, 0, .33, -.33))
            pts = [(a, b), ((a+c)/2, b+drift), (c, b+drift)]
            self.line(self.r.choice([light, edge]),
                      *((x+j, y+i) if vertical else (x+i, y+j) for i, j in pts), width=.33)

    def knob(self, x, y, radius=2):
        self.oval(x, y+.7, radius+.4, radius, INK)
        self.oval(x, y, radius, radius, '#bf7331', BARK)
        self.oval(x+.3, y-.5, radius*.6, radius*.45, GLINT)

    def sprig(self, x, y, dx, dy, size=1):
        # Paired leaves with dark undersides, lit tips and a broken central vein.
        self.line('#334334', (x, y), (x+dx, y+dy))
        for i in range(1, 9):
            a, b = x+dx*i/8, y+dy*i/8
            s = (1.2-i*.055)*size
            u = (-1)**i * self.r.uniform(3, 7)*s
            v = self.r.uniform(-4, 2)*s+dy*.12
            self.poly('#253c32', (a, b), (a+u*.36, b-2*s), (a+u, b+v),
                      (a+u*.6, b+v+2.6*s), (a+u*.24, b+2*s))
            self.poly(self.r.choice(['#51804a', '#729442', '#96af49']),
                      (a, b), (a+u*.33, b-2.2*s), (a+u, b+v), (a+u*.54, b+v+s))
            self.line('#cbd661', (a+u*.34, b-s), (a+u*.8, b+v*.85), width=.6)

    def flowers(self, x, y, n, spread):
        for _ in range(n):
            u = x+self.r.uniform(-spread, spread)
            v = y+self.r.uniform(-spread*.4, spread*.4)
            self.oval(u, v+.5, 2.5, 2, '#773638')
            color = self.r.choice(['#f6734a', '#f6957c', '#fff2bd'])
            for i in range(5):
                self.oval(u+1.4*cos(i*1.257), v+sin(i*1.257), 1, 1, color)
            self.oval(u, v-.2, .8, .8, '#ffcb44')


def _rug(p):
    # Woven wool, with a foreshortened compass rose and knotted fringe.
    for x in range(219, 382, 2):
        for y, d in ((203, -1), (288, 1)):
            end = y+d*p.r.uniform(4, 7)
            p.line('#8f503f', (x-1, y), (x-1, end+1), width=1.6)
            p.line('#e2af6a', (x, y), (x-.7, end), width=1.3)
    for n, col in enumerate(('#66363a', '#a84534', '#e4a95c', '#733141', '#763845',
                             '#743239', '#c5844b', '#e0b168', '#882e34', '#b94f39')):
        p.box(213+n, 201+n, 387-n, 289-n, col, radius=6-n*.45)
    for i in range(2):
        for a, b in [(x, 205+i*80) for x in range(221, 384, 8)] + [
                (217+i*166, y) for y in range(213, 280, 8)]:
            p.poly('#e9b969', (a-3,b), (a,b-2), (a+3,b), (a,b+2))
            p.oval(a,b,1,1,'#426663')
    for y in range(215, 280, 10):
        for x in range(230+(y//10%2)*7, 377, 14):
            p.line('#ce7342', (x-5,y), (x,y-3), (x+5,y), (x,y+3), (x-5,y), width=.7)
            p.oval(x,y,1.3,.8,'#e19752')
    for radius, col in [(44,'#81313b'), (40,'#edb463'), (36,'#3b5f5a'), (31,'#587669'),
                        (26,'#e6a959'), (21,'#ad4939'), (14,'#792e36'), (9,'#ffce70')]:
        pts = []
        for i in range(16):
            r = radius*(.62 if i%2 else 1)
            pts.append((300+r*cos(i*pi/8), 245+r*.66*sin(i*pi/8)))
        p.poly(col, *pts)


def _floor(p):
    p.box(161, 147, 440, 325, '#754034')
    for i, y in enumerate(range(150, 323, 11)):
        x = 162
        while x < 438:
            u = min(439, x + (41+27*(i%3) if x == 162 else p.r.randint(65, 103)))
            if 439-u < 25:
                u = 439
            p.plank(x, y, u, y+11, p.r.choice(['#c6804c','#cf8c52','#b97747','#c57c45']),
                    '#e5a464', '#915139')
            for a in (x+2, u-2):
                for b in (y+3, y+8):
                    p.oval(a,b,.55,.44,'#83402f')
            if p.r.random() < .6:
                a = p.r.uniform(x+11, u-11)
                p.line('#a35b36', (a-9,y+6), (a-3,y+5), (a+2,y+5), (a+9,y+6), width=.65)
                p.oval(a,y+6.6,2.4,.75,'#985031')
            x = u
    _rug(p)
    # Sun through the divided lights: leave visible seams across the floorboards.
    sun = _Paint(0)
    for a in (233, 255, 277):
        for b in (0, 29):
            x = a+b*.59
            sun.poly((255,235,144,72), (x,200+b), (x+19,200+b),
                     (x+34,225+b), (x+15,225+b))
    p.im.alpha_composite(sun.im)
    for i in range(31):
        x, y = p.r.uniform(259, 331), p.r.uniform(170, 239)
        p.oval(x,y,.5,.5,'#ffde8a')


def _window(p):
    p.plank(213, 68, 303, 134, '#894432', '#e1a966', INK)
    p.box(219, 73, 297, 129, '#ffdb8d', BARK)
    # Coastal air, headland and a single white sail behind the panes.
    for y, c in [(76,'#7dcada'),(83,'#a9e3e3'),(90,'#fcf3c5'),(99,'#4eafbd'),
                 (106,'#78d2c8'),(116,'#b4e8cc')]:
        p.box(222,y,294,126,c)
    p.poly('#839e82', (222,87),(229,91),(243,95),(255,98),(222,99))
    p.poly('#fcffde', (266,103),(273,90),(273,103))
    p.poly('#fff0bc', (274,103),(274,95),(279,103))
    p.line('#97583b',(265,104),(279,104),width=1.4)
    for _ in range(57):
        x = p.r.uniform(222,288)
        y = p.r.uniform(106,125)
        p.line('#fefbc7', (x,y), (x+p.r.uniform(1,6),y), width=.65)
    for x in [237, 258, 280]:
        p.plank(x-1.5,75,x+1.5,127,'#bc7139',GLINT)
    for y in [88, 110]:
        p.plank(221,y,295,y+3,'#b56c36',GLINT)
    p.plank(209,130,307,137,'#b76d42',GLINT,INK)
    p.plank(207,128,309,132,'#f1ae59','#fff1ad')
    p.plank(203,64,313,68,'#965438',GLINT)
    for side in (-1,1):
        x = 258+side*47
        p.knob(x+side*9,66,2.6)
        for i, col in enumerate(('#634135','#bd7a4b','#f2ca89','#ffedb9','#d9a763','#f6d794')):
            a = x+side*(4-i*4)
            b = x+side*(4-i*1.5)
            p.poly(col, (a,68),(a-side*6,68),(b-side*3,105),(a-side*3,135-i%3),
                   (a+side*2,135-i%3),(b+side*1,104))
        p.plank(x-5,103,x+6,107,'#9b4532','#ffbc53')
        p.line('#d58f38',(x,106),(x-side*3,115),width=1.3)
        p.knob(x-side*3,115)
    for x in [228, 233, 241]:
        p.sprig(233,120,x-233,-p.r.randint(10,16),.75)
    p.box(227,119,239,128,'#b94730',BARK,2)
    p.box(226,118,240,121,'#e17b42',BARK)
    p.flowers(233,110,5,6)


def _drawers(p, x, y, w, h, count):
    p.box(x,y,x+w,y+h,INK)
    for i in range(count):
        left = x+i*w/count+1
        right = x+(i+1)*w/count-1
        p.plank(left,y+1,right,y+h-1,'#975032','#da904c')
        p.box(left+2,y+3,right-2,y+h-3,'#ac6038','#7f3d28',1)
        p.knob((left+right)/2, y+h/2)


def _shelves(p):
    # Recessed bookcase. Small books lie flat, tall volumes lean on their neighbours.
    p.box(319,72,425,172,'#613a34',INK)
    p.box(327,76,418,154,'#3b2425',INK)
    books = [('#ad3d2c','#f7884b'), ('#477968','#94ba7a'), ('#3d6579','#75b6bd'),
             ('#c78737','#ffd575'), ('#874640','#de7961'), ('#7a4d64','#bf7883'),
             ('#a88355','#e7c686')]
    for i, base in enumerate((99, 123, 147)):
        start = 330
        end = 416
        if i != 1:
            x = start if i == 2 else end-20
            for j in range(3):
                y = base-j*4.6
                a = x+p.r.uniform(-1,1)
                color, light = p.r.choice(books)
                p.box(a,y-4,a+19,y,color,INK,1)
                p.box(a+3,y-3,a+18,y-1.6,'#ddbc83')
                p.box(a+1,y-3,a+2,y-2,light)
            if i == 2:
                start += 22
            else:
                end -= 22
        while start+4 < end:
            size = min(p.r.uniform(4.5, 8), end-start)
            right = start+size
            top = base-p.r.randint(12, 19)
            lean = -3 if end-right < 5 else 0
            color, light = p.r.choice(books)
            p.poly(color, (start+lean,top),(right+lean,top),(right,base),(start,base),edge=INK)
            p.line(light, (start+lean+1,top+1), (start+1,base-1), width=.8)
            p.line(light, (start+lean+1,top+1), (right+lean-1,top+1), width=.65)
            for b in p.r.choice(((3,5),(2,9,10),(4,),())):
                a = start+lean*(1-b/(base-top))
                p.line('#eab964', (a+1,top+b),(a+size-1,top+b),width=.65)
            if p.r.random() < .5:
                p.box(start+1,base-3,right-1,base-2,'#dac18a')
            start = right-.25
        p.plank(326,base,421,base+4,'#894430','#d78643')
    _drawers(p,326,151,94,17,3)
    for x in (320,417):
        p.plank(x,74,x+8,170,'#87432e','#d38346',INK)
        p.line('#512833',(x+5,83),(x+5,160),width=1.5)
        p.plank(x-1,76,x+9,81)
        p.plank(x-1,163,x+9,172)
    p.plank(319,168,426,174,'#7b392d','#be673c',INK)
    p.plank(319,70,426,78,'#894831','#e39a51',INK)
    p.plank(316,65,428,73,'#b76737','#ffbe65',INK)
    for x in range(322,424,7):
        p.box(x,74,x+3,76,'#ce763c')
    # Tied letter packets and trailing ivy on top of the case.
    for j in range(3):
        x = 340+j%2*2
        y = 66-j*4
        p.box(x,y-4,x+21,y,'#e1c28d','#663837',1)
        p.line('#9a4830',(x+7,y-4),(x+7,y))
    p.box(392,56,407,66,'#3d7471',INK,2)
    p.oval(399,56,9,2,'#233c3c','#e7a251')
    for dx, dy in [(-15,3),(-7,-8),(1,-10),(9,-8),(21,4),(24,17),(14,24),(-12,17)]:
        p.sprig(399,55,dx,dy)



def _basket(p):
    # Woven sea-grass basket, with two rolled charts and a folded cloth.
    p.oval(403,200,25,5.5,'#8e4d32')
    p.oval(405,199,21,5,'#65332c')
    p.poly('#94512d',(385,176),(425,176),(421,198),(417,201),
           (393,201),(389,198),edge=INK)
    for i in range(7):
        y = 179+i*3
        a = 386+i*.55
        p.line('#5e3624',(a,y-2),(a+7,y),(803-a,y),(810-a,y-2),width=1.5)
        for j in range(7):
            x = a+j*(405-a)*2/7
            v = y-(j in (0,6))
            p.line(('#eba45d','#c37942')[(i+j)%2],(x,v+.4),(x+3,v+1),(x+4,v+.4),width=1.5)
    p.oval(405,176,20.5,4,'#67362b',INK)
    p.oval(405,175,19,3.8,'#41242a','#e9a155')
    for x,y,dx in ((398,154,-9),(413,160,6)):
        u = x+dx
        p.poly('#d39e61',(x-4,178),(u-4,y),(u+4,y),(x+4,178),edge=BARK)
        p.line('#ffdfa3',(u-2,y),(x-2,177),width=2)
        p.oval(u,y,4.2,2.4,'#ffecb7',BARK)
        p.oval(u,y,2,1.3,'#b9743e')
        p.line('#94342b',(x+dx*.38-3,169),(x+dx*.38+4,168),width=2)
    p.poly('#477875',(399,174),(413,174),(417,177),(414,193),(408,194),
           (405,192),(399,194),(396,191),(396,178),edge='#293536')
    p.line('#7db297',(398,187),(399,177),(401,175),(412,175),width=1.4)
    p.line('#23545b',(407,177),(405,187),(405,191),width=1.6)
    for y in (187,190):
        p.line('#eace8c',(397,y),(401,y+1),(405,y),(409,y+1),(414,y),width=1)


def _hanging_ivy(p):
    # A small suspended terracotta pot breaks the straight rhythm of the posts.
    p.line(BARK,(169,81),(178,49),(188,81),width=1.3)
    p.knob(178,49)
    p.poly('#b44c29',(168,81),(188,81),(184,94),(172,94),edge=INK)
    p.line('#ed9452',(171,82),(174,92),(181,92),width=1.4)
    p.plank(166,78,189,83,'#b35028','#ffb651')
    for dx,dy in [(-8,-9),(1,-14),(8,-8),(4,7),(-10,16),(-7,35)]:
        p.sprig(176,78,dx,dy,.86)
    p.flowers(175,76,6,6)


def _room():
    p = _Paint(308)
    _floor(p)
    p.box(160,47,442,158,'#efc787',INK)
    # Lime plaster fragments, pilasters, a lower row of inset panels.
    for _ in range(325):
        a, b = p.r.uniform(166,429), p.r.uniform(58,149)
        p.line(p.r.choice(['#f8da9c','#deab70']), (a,b), (a+p.r.uniform(1,6),b),width=.66)
    for x in range(165,428,15):
        p.plank(x,137,x+15,157,'#9b5636','#bf773e')
    p.plank(162,134,435,140,'#9d5739','#eaa155',INK)
    p.plank(162,154,438,161,'#80402c','#ce7e47',INK)
    p.plank(158,43,444,58,'#86432f','#cc7b41',INK)
    p.plank(164,55,438,61,'#733930','#ab5731',INK)
    for x in (159,305,429):
        p.plank(x,51,x+12,160,'#83402b','#c97440',INK)
    # Timber returns step down to the height of the cutaway at the front.
    for x, d in ((156,1),(446,-1)):
        p.poly('#703c31',(x,45),(x+17*d,53),(x+17*d,158),
               (x+10*d,319),(x,324),edge=INK)
        p.plank(min(x,x+d*11),45,max(x,x+d*11),324,'#a05730','#f0a850',INK)
        for y in (44,143,225,309):
            a = min(x,x+d*14)
            p.plank(a,y,a+14,y+11,'#aa6039','#e79954',INK)
            p.knob(a+7,y+6,1.5)
    _window(p)
    # Pendulum clock and two postcard-sized coastal prints.
    p.plank(186,83,201,110,'#843b2f','#bc7338',INK)
    p.box(189,88,198,107,'#422832',INK,2)
    p.line('#c98a42',(193,89),(193,101),width=1.6)
    p.knob(193,102,3.8)
    for radius, color in [(15,'#753528'),(13,'#d78945'),(11.5,'#ffecb4')]:
        p.oval(193,80,radius,radius,color,INK)
    for i in range(12):
        p.oval(193+9*cos(i*pi/6),80+9*sin(i*pi/6),.7,.7,BARK)
    p.line(INK,(189,77),(193,80),(197,74),width=1.3)
    p.knob(193,80,1.3)
    for x,y in [(177,115),(191,121)]:
        p.box(x,y,x+13,y+10,'#ffedc5','#a36440')
        p.box(x+2,y+2,x+11,y+7,'#90cccb')
        p.poly('#477668',(x+2,y+7),(x+7,y+3),(x+11,y+7))
        p.knob(x+6,y,1)
    _shelves(p)
    _basket(p)
    _hanging_ivy(p)
    # The sill belongs to the exterior; do not paint over the existing stair.
    p.box(154,325,448,331,(0,0,0,0))
    # Diffuse window light, contact occlusion and cast shadows, in pixel steps.
    shade = Image.new('L', (294,291))
    light = Image.new('L', shade.size)
    for y in range(40,331):
        row = .19*exp(-abs(y-162)/11) + .25*exp(-abs(y-60)/8) + .11*exp(-abs(y-317)/11)
        for x in range(154,448):
            value = row + .24*exp(-min(abs(x-165),abs(x-437))/15)
            if 311 < x < 425:
                value += .34*exp(-abs(y-173)/6)
            sun = exp(-((x-258-(y-112)*.49)/65)**2-((y-112)/135)**2)
            shade.putpixel((x-154,y-40), round(value*22)*11)
            light.putpixel((x-154,y-40), round(sun*12)*21)
    lit = ImageChops.add(p.im, Image.new('RGBA', SIZE, (30,25,11,0)))
    room = Image.composite(lit, p.im, light.resize(SIZE, Image.Resampling.NEAREST))
    room = Image.composite(Image.new('RGBA',SIZE,'#26132e'), room,
                           shade.resize(SIZE,Image.Resampling.NEAREST))
    return Image.composite(room, Image.new('RGBA',SIZE), p.im.getchannel('A'))


def _desk():
    p = _Paint(803)
    p.oval(242,213,57,10.6,(46,19,40,78))
    p.box(191,192,292,212,(45,21,35,85),radius=6)
    for x in (191,279):
        p.plank(x,181,x+10,211,'#603230','#a34a29',INK)
    p.plank(194,197,288,207,'#6b3228','#95462c',INK)
    for x in (188,285):
        p.oval(x+5,221,8.5,2.7,(45,18,29,140))
        p.plank(x,196,x+10,223,'#88432b','#e59450',INK)
        for y in (203,216):
            p.plank(x-1,y,x+11,y+4,'#a4552c','#de873e',INK)
        p.box(x+3,208,x+7,215,'#763327','#572328')
        p.knob(x+5,211,1.3)
    _drawers(p,187,190,39,14,1)
    _drawers(p,268,190,29,14,1)
    p.plank(184,187,299.67,195,'#87452e','#f3ac54',INK)
    p.plank(185,173,299,191,'#bf7237','#ffbf65',BARK)
    for y in (179,185):
        p.line('#995030',(186,y),(298,y),width=.66)
        p.line('#efa74d',(186,y+.66),(298,y+.66),width=.66)
    p.line(GLINT,(185,190),(297,190),width=1.33)
    # A green leather writing mat. Leave its centre clear for the loose book.
    p.box(220,175,269,189,'#2f5449','#562d23',2)
    p.box(222,176,267,187,'#41685a','#dfb469',1)
    for x in (224,265):
        p.oval(x,181.5,1.4,1.4,'#ba934e')
    # Wax-sealed letters, inkpot and a pale gull feather.
    p.poly('#6b3027',(270,182),(290,178),(293,186),(272,189))
    p.poly('#ecc183',(270,180),(290,179),(292,187),(271,187),edge=BARK)
    p.poly('#fff0bc',(272,178),(290,180),(289,187),(271,185),edge='#ad6334')
    p.line('#b3733f',(273,179),(281,184),(289,181),width=.66)
    p.oval(281,183.5,2,1.5,'#b83426','#7d3029')
    p.line('#ff9d67',(280,183),(281,182.5),width=.66)
    p.oval(214,182,5,1.5,'#753528')
    p.box(211,176,218,182,'#1c3742',INK,2)
    p.oval(214,176,2.8,1.1,'#241624','#f0b056')
    p.line('#9adaaf',(212,179),(212,180.7))
    p.poly('#fff2c7',(214,176),(216,171),(223,169),(221,173),(219,173),(219,174),edge='#946342')
    p.line('#ffe5a0',(214,176),(221,170))
    # Brass oil lamp: reservoir, adjustable burner and cold wick stay on the desk.
    p.oval(199,183,12,3,'#894527')
    p.oval(201,182,9,3,'#b77128',INK)
    p.oval(201,181,7,2,'#da9135',BARK)
    p.box(198,176,204,182,'#a65921',BARK)
    p.line('#ffe18b',(200,177),(200,181))
    p.oval(201,175,7,4,'#c57829',INK)
    p.oval(199,174,3,1.5,GLINT)
    p.oval(201,173,6,1.6,'#813e27',BARK)
    p.knob(208,174,1.6)
    p.box(200,169,202,172,'#412630')
    return p.im


def _lamp():
    # Fade as a single layer: a pool on the oak, amber halo and a hot centre.
    p = _Paint(0)
    for x,y,w,h,opacity,color in [(217,182,49,11,105,(255,183,47)),
                                  (201,165,44,43,140,(255,167,40)),
                                  (201,165,17,17,220,(255,207,69))]:
        glow = _Paint(0)
        for i in range(60,0,-1):
            a = round(opacity*(1-i/61)**1.65)
            if a:
                glow.oval(x,y,w*i/60,h*i/60,(*color,a))
        p.im.alpha_composite(glow.im)
    p.oval(201,169,5,3,'#ff912a')
    p.poly('#ffe064',(197,169),(197,165),(201,159),(202,155),
           (205,163),(206,167),(204,170),(200,171))
    p.poly('#ffffdb',(199,169),(200,166),(202,162),(204,168),(202,170))
    p.line('#fff5b0',(197,172),(204,172),width=1.3)
    return p.im


def _chair():
    p = _Paint(60)
    p.oval(249,242.5,25,9.2,(40,16,30,95))
    for x in (230,262):
        p.plank(x,215,x+6,239,'#723730','#b56536',INK)
    for x in (228,263):
        p.oval(x+3.5,249,6,2.8,(40,16,30,155))
        p.plank(x,220,x+7,251,'#86412f','#d98943',INK)
        p.plank(x-1,244,x+8,248,'#9b4e2a','#d98943',INK)
    p.plank(226,221,272,234,'#994b2f','#ee9d4c',INK)
    p.plank(231,231,267,236,'#8a402f','#b26832',INK)
    # Piped cushion, short creases and a slightly bowed front rail.
    p.box(226,210,272,230,'#24413e',INK,5)
    p.box(227,210,271,227,'#478373','#b08c47',5)
    p.box(230,211,268,223,'#63997b','#91b779',4)
    for x, d in ((229,1),(269,-1)):
        p.line('#387063',(x,225),(x+d*5,220),width=1.3)
        p.line('#a5c885',(x+d*2,225),(x+d*5,222),width=.7)
        p.line('#397060',(x,221),(x+d*7,218))
    p.line('#eeba65',(229,226),(235,228),(263,228),(269,226),width=.66)
    for x in (226,266):
        p.plank(x,197,x+6,232,'#8b442c','#e69d4b',INK)
        p.knob(x+3,196,3.8)
    p.box(228,196,270,218,'#904728',INK,6)
    p.box(230,197,268,216,'#bc6b32','#f3b657',5)
    p.box(232,199,266,214,'#28514e','#502627',4)
    p.box(234,200,264,212,'#47796a','#86b183',3)
    for x in (240,249,258):
        p.line('#33584c',(x-3,203),(x,206),(x+3,203),width=.7)
        p.line('#83a977',(x-3,209),(x,206),(x+3,209),width=.7)
        p.knob(x,206,1.6)
    p.knob(249,196,2.8)
    return p.im


def _trim():
    p = _Paint(391)
    # Cut through both side walls so only the doorway opens onto the path.
    for x in (155,435):
        p.plank(x,160,x+11,311,'#67362b','#d29151',INK)
        p.plank(x+2,158,x+8,309,'#bb7946','#f3c883',INK)
        for y in (162,237,301):
            p.plank(x-1,y,x+12,y+11,'#aa6531','#f5c27e',INK)
    # Garden-facing masonry below the cut, with the full 307..366 opening.
    # Extra margin prevents Lanczos fringe from touching the passage at 2×.
    for x, u in ((156,305),(369,446)):
        p.box(x,310,u,329,'#593433',INK)
        for a in range(x+1,u-2,16):
            p.box(a,316,min(u-1,a+15),328,p.r.choice(['#ac7751','#986041','#b27849']),BARK,1)
            p.line('#d09968',(a+1,319),(min(u-1,a+13),319),width=.7)
        p.plank(x,309,u,319,'#834731','#de9954',INK)
        p.plank(x,308,u,314,'#bf7842','#f8bd68',INK)
        for a in (x, u-13):
            p.plank(a,305,a+13,329,'#81402d','#c16c39',INK)
            p.plank(a,303,a+13,311,'#be6c36','#ffc875',INK)
            p.knob(a+6.5,307,2.5)
    for x,w in ((182,17),(281,12),(410,24)):
        p.oval(x,319,w+6,6,(38,26,34,124))
        p.box(x-w,305,x+w,320,'#81382b',INK,3)
        p.plank(x-w-2,303,x+w+2,310,'#b7532d','#fa9650',INK)
        for a in range(x-w+3,x+w-1,6):
            p.line('#c16236',(a,311),(a,317),width=1.3)
        for i in range(14):
            dx = p.r.uniform(-w,w)
            p.sprig(x+dx*.5,304,dx*.85,p.r.uniform(-30,-4)+abs(dx)*.55,1.15)
        for dx in (-w,w):
            p.sprig(x+dx,301,dx*.2,20,.75)
        p.flowers(x,293,round(w*.8),w)
    return p.im


def interior() -> dict[str, Image.Image]:
    """Return independent 3× RGBA planes, each anchored at (154, 40)."""
    return {'room': _room(), 'desk': _desk(), 'lamp': _lamp(),
            'chair': _chair(), 'trim': _trim()}
