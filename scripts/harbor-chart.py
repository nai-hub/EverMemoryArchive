"""Paint the isolated harbor's pocket chart, from scratch, with Pillow.

All coordinates here are ink on the map. Labels and usable exits live in the
workbench. This static illustration has no resident, item or progress layer.
"""
from math import cos, sin, pi, hypot
from pathlib import Path
from random import Random

from PIL import Image, ImageColor, ImageDraw

OUT = Path(__file__).resolve().parents[1] / 'plugin/workbenches/ema-friends/ui/town-chart.webp'
W, H = 440, 356
sheet = Image.new('RGB', (W, H), '#347d98')
d = ImageDraw.Draw(sheet)
rng = Random(511700)
ri, pick = rng.randint, rng.choice
ink, timber, cream = '#593e39', '#985f3b', '#fff6d3'
moss, leaf, grove = '#395843', '#82ae43', '#255851'


def line(points, fill, width=1):
    d.line(points, fill, width, joint='curve')


def poly(points, color, edge=None):
    d.polygon(points, color, edge)


def rect(x, y, w, h, color, edge=None):
    d.rectangle((x, y, x+w-1, y+h-1), color, edge)


def oval(x, y, w, h, color, edge=None):
    d.ellipse((x-w, y-h, x+w, y+h), color, edge)


def curve(points):
    """Sample a smooth pen stroke on the pixel grid."""
    out = []
    pts = (points[0], *points, points[-1])
    for i in range(1, len(pts)-2):
        a, b, c, e = pts[i-1:i+3]
        n = round(hypot(c[0]-b[0], c[1]-b[1])*1.6)+1
        for j in range(n):
            t = j/n
            weights = (-t*(1-t)**2, 2-5*t*t+3*t**3, t+4*t*t-3*t**3, -t*t+t**3)
            out.append(tuple(round(sum(p*f for p, f in zip(v, weights))/2) for v in zip(a, b, c, e)))
    return out + [points[-1]]


def star(x, y, r=2):
    rect(x-r, y, r*2+1, 1, cream)
    rect(x, y-r-1, 1, r*2+3, '#fffff0')


def wash(points, tones, streaks, roughness):
    """Layers of pigment with a broken edge."""
    box = Image.new('1', sheet.size)
    b = ImageDraw.Draw(box)
    b.polygon(points, 1)
    for x, y in points[::6]:
        r = ri(1, roughness)
        b.ellipse((x-r, y-r//2, x+r, y+r//2+1), 1)
    layer = Image.new('RGB', sheet.size, tones[0])
    brush = ImageDraw.Draw(layer)
    for _ in range(streaks):
        x, y = ri(-18, W), ri(-7, H)
        r = ri(2, roughness*2+6)
        brush.ellipse((x-r, y-r//4, x+r, y+r//4), pick(tones))
    sheet.paste(layer, mask=box)


# Two crescents of pale sand enclose the jetty and the tide pool.
strand = curve([(-20,305), (25,306), (79,295), (131,299), (170,320), (219,326),
                (270,313), (294,305), (339,307), (389,291), (395,272),
                (409,256), (405,228), (366,198), (309,186), (252,164),
                (231,147), (248,121), (295,113), (338,107), (362,84),
                (377,50), (369,18), (375,-30)])
green = curve([(-20,278), (58,271), (132,285), (179,304), (222,308), (256,288),
               (283,269), (306,260), (323,235), (303,214), (276,204),
               (240,185), (211,160), (205,133), (228,117), (278,99),
               (332,91), (350,62), (364,33), (351,-25)])


def land(edge, x=0, y=0):
    return [(-36,-40)] + [(a+x, b+y) for a, b in edge]


def paint_coast():
    wash(land(strand, 67, 43), ['#2b849f','#30859f','#337b9c'], 960, 9)
    wash(land(strand, 45, 29), ['#3599a6','#3f99a2','#309ca9'], 900, 8)
    wash(land(strand, 29, 22), ['#43b3b3','#58beb4','#50b6b4'], 1600, 7)
    wash(land(strand, 14, 11), ['#7ccfc0','#91d8bc','#66cabc'], 2100, 5)
    wash(land(strand, 4, 6), ['#caf0cd','#def7cf','#bce9cb'], 500, 4)
    for _ in range(2050):
        x, y = ri(0, W-1), ri(0, H-1)
        color = pick(['#71d4c3','#a6e9d1','#e0f5db','#80d4c9'])
        rect(x, y, ri(1, 7), 1, color)
        if ri(0, 12) == 0:
            star(x, y, 1)
    for i, (x, y) in enumerate(strand):
        if i % 75 < 48:
            rect(x+10+int(4*sin(i/21)), y+9+int(4*cos(i/14)), ri(1, 3), 1, '#e0fce1')
        if i % 35 < 19:
            rect(x+5, y+5, ri(1, 4), 1, '#fffce3')
    wash(land(strand), ['#f6cf87','#ffdc97','#ffdb92'], 1200, 4)
    wash(land(strand, -6, -7), ['#ffe3a3','#ffe7b2','#ffecbf'], 1900, 4)
    for x, y in strand[::2]:
        rect(x-ri(3, 19), y-ri(4, 15), ri(1, 3), 1, pick(['#eebf77','#fffae0','#f9c476']))
    # Low ochre cliffs, with cool shadows under the overhang.
    for dy, fx in [(10,'#90684e'), (8,'#d6925e'), (6,'#e7ac6e'), (4,'#cb8d52'), (2,'#735c3f')]:
        poly(land(green, 3 if dy > 6 else 1, dy), fx)
    for x, y in green[::15]:
        t = ri(1, 5)
        rect(x, y+2, t, ri(3, 7), pick(['#9a6847','#efbf7d','#b97c4a']))
        rect(x-1, y+4, 1, 3, '#94664a')
    meadow = ['#aaca68','#b4d370','#bcd973','#b4d170']
    wash(land(green), meadow, 1700, 6)
    grass = {ImageColor.getrgb(color) for color in meadow}
    for _ in range(1300):
        x, y = ri(0, W-1), ri(0, H-1)
        if sheet.getpixel((x, y)) in grass:
            rect(x, y, ri(1, 3), 1, pick(['#e4e187','#8eba54','#bfdb6a']))
            if ri(0, 4) == 0:
                rect(x+2, y-2, 1, 2, '#83b346')
                rect(x, y-1, 1, 2, '#97b653')


def track(points):
    path = curve(points)
    for radius, color in [(6, '#bf9e60'), (5, '#ffdfa1'), (4, '#ffe8b4')]:
        for x, y in path:
            oval(x, y, radius, radius-1, color)
    length = 0
    u, v = path[0]
    for x, y in path:
        length += hypot(x-u, y-v)
        if length >= 8:
            oval(x, y+1, 2, 1, '#eda568')
            oval(x, y, 2, 1, '#ac5e33')
            rect(x-1, y-1, 2, 1, '#ce7133')
            length -= 8
        u, v = x, y


def flower(x, y, color):
    rect(x, y, 1, 3, moss)
    rect(x-1, y+1, 1, 1, leaf)
    rect(x-1, y-1, 3, 2, color)
    rect(x, y-2, 1, 3, color)
    d.point((x, y-1), '#ffe173')


def patch(x, y, width, color):
    for _ in range(width//2):
        flower(x+ri(-width, width), y+ri(-4, 4), pick([color, cream, color]))


# Each canopy is a small cluster of staggered leaf masses. The same light
# hits the roof tiles, foliage and rock faces from the upper left.
boughs = [
    [grove, '#326c4a','#468943','#78aa48','#abcb53','#dce37a'],
    ['#21574e','#24735b','#338d5e','#6aad53','#a5cd55','#cadc65'],
    ['#3c6545','#5d8741','#8ab348','#adce51','#d2df68','#f4ed98'],
]


def tree(x, y, r, bush=False):
    colors = pick(boughs)
    oval(x+2, y-1, r, max(2, r//3), '#7c9e4c')
    if not bush:
        rect(x-2, y-r, 6, r+1, ink)
        rect(x-1, y-r, 2, r, '#b47644')
        rect(x-3, y-1, 9, 2, '#754637')
    y -= r if bush else round(1.34*r)
    clusters = [(x+round(r*k/10), y+round(r*l/10), max(3, round(r*m/10)))
                for k, l, m in [(-6,2,5),(1,3,6),(6,1,5),(-4,-2,6),(4,-3,5),(0,-6,6)]]
    for dx, dy, size in clusters:
        oval(dx, dy, size+1, size+1, colors[0])
    for dx, dy, size in clusters:
        oval(dx, dy, size, size, colors[1])
        oval(dx-1, dy-1, size-1, size-1, colors[2])
        oval(dx-1, dy-size//2, size-2, max(1, size//2), colors[3])
        for _ in range(size*2):
            u, v = ri(-size+1, size-1), ri(-size+1, size-1)
            if u*u+v*v <= size*size:
                tone = ri(3, 5) if u+v < -size/2 else ri(1, 3)
                rect(dx+u, dy+v, ri(1, 3), ri(1, 2), colors[tone])


def coppice(x, y, n, width, height):
    trees = [(x+ri(-width, width), y+ri(-height, height), ri(6, 15)) for _ in range(n)]
    for a, b, r in sorted(trees, key=lambda t:t[1]):
        tree(a, b, r)


def pine(x, y, r):
    oval(x+2, y, r, 3, '#719447')
    rect(x-2, y-9, 5, 11, ink)
    rect(x-1, y-7, 2, 8, '#af7141')
    # Staggered branches scallop into the darker tier below.
    for i in range(4):
        w = r-i*2
        yy = y-7-i*r//2
        silhouette = [(x,yy-w-4),(x+w-2,yy-4),(x+w,yy+1),
                      (x+w//2,yy),(x+w//3,yy+3),(x,yy+1),
                      (x-w//2,yy+4),(x-w//3,yy+1),(x-w,yy+2),(x-w+3,yy-3)]
        poly(silhouette, '#286358', '#204d45')
        poly([(x,yy-w-3),(x+w-2,yy),(x+2,yy-2),(x,yy),(x-2,yy-1),(x-w+1,yy)], '#3a8856')
        poly([(x,yy-w-3),(x+1,yy-4),(x-2,yy-6),(x-4,yy-2),(x-3,yy-5),(x-w+2,yy)], '#6aa94b')
        line([(x,yy-w-3),(x-w+3,yy-3)], '#bdce69')


def fence(x, y, n, dy=0):
    for h in (-7, -3):
        line([(x-2, y+h), (x+n*7-4, y+h+dy*n)], '#78452f', 3)
        line([(x-2, y+h-1), (x+n*7-4, y+h+dy*n-1)], '#dfa35a')
    for i in range(n):
        u, v = x+i*7, y+i*dy
        rect(u-2, v-10, 5, 11, '#c68348', '#62492e')
        rect(u-1, v-11, 3, 2, timber)
        rect(u-1, v-10, 1, 9, '#ffe398')
        rect(u+1, v-6, 1, 2, ink)


def garden(x, y):
    oval(x+2, y-11, 50, 14, '#7d9b45')
    fence(x-36, y-33, 11)
    for j, c in enumerate(['#d94238','#ed892b','#8fc453']):
        yy = y-28+j*12
        poly([(x-31-j*4,yy-5),(x+31+j*4,yy-5),(x+35+j*4,yy+6),(x-35-j*4,yy+6)],
             '#9f6034', '#784934')
        rect(x-30-j*4, yy-4, 60+j*8, 3, '#d29048')
        rect(x-31-j*4, yy+4, 63+j*8, 2, '#6d4932')
        for i in range(7):
            xx = x+(9+j)*(i-3)
            oval(xx, yy, 4, 3, '#315c39')
            rect(xx-3, yy-3, 3, 2, '#79ad34')
            rect(xx+1, yy-4, 2, 4, '#bed341')
            if j == 2:
                oval(xx, yy, 3, 3, c)
                rect(xx-2, yy-2, 3, 2, '#dded80')
                rect(xx+2, yy-1, 1, 3, '#408144')
            else:
                oval(xx-1, yy+1, 2, 2, c)
                rect(xx-2, yy, 2, 1, '#ffd681')
    for i in (-1, 1):
        for j in range(5):
            xx, yy = x+i*(37+2*j), y-30+j*8
            rect(xx-2, yy-7, 5, 10, '#d4964e', '#764533')
            rect(xx-1, yy-6, 2, 4, '#ffe5a0')
    # A straw hat, a pole and a loose bit of red cloth.
    x += 12
    y -= 42
    rect(x-2, y-3, 5, 25, timber, ink)
    line([(x-12,y+8),(x+14,y+5)], ink, 3)
    poly([(x-13,y+7),(x+11,y+4),(x+11,y+10),(x+5,y+11),
          (x+7,y+16),(x-5,y+17),(x-5,y+11),(x-13,y+12)], '#58849c', ink)
    rect(x-4, y+9, 4, 6, '#85a9bc')
    oval(x, y, 6, 6, '#ffd28b', ink)
    for u in (x-3,x+2):
        rect(u, y, 1, 2, ink)
    oval(x-1, y-5, 7, 6, '#ffc056', '#91502a')
    rect(x-8, y-6, 15, 3, '#d85735')
    oval(x-1, y-3, 11, 2, '#ffe080', '#945531')
    line([(x-4, y+5),(x+5, y+6),(x+14, y+1),(x+19, y+2)], '#c74130', 3)
    rect(x+5, y+4, 5, 1, '#fa9561')


def window(x, y, w, h):
    rect(x, y, w, h, '#9c5435', ink)
    rect(x+2, y+2, w-4, h-4, '#ffc454')
    rect(x+2, y+h//2, w-5, h//2-2, '#fff4a1')
    rect(x+w//2, y+1, 1, h-2, timber)
    rect(x+1, y+h//2-1, w-2, 1, timber)
    rect(x-1, y+h-1, w+2, 2, ink)
    rect(x, y+h-1, w, 1, '#ffdeb4')


def mailbox(x, y):
    oval(x, y, 7, 2, '#866036')
    rect(x-2, y-12, 5, 13, '#cb442c', ink)
    rect(x-5, y-17, 11, 13, '#ef4935', ink)
    oval(x, y-17, 6, 3, '#f04430', '#792f2d')
    rect(x-5, y-16, 11, 2, '#a33025')
    rect(x-3, y-15, 2, 9, '#ff9755')
    rect(x+2, y-15, 2, 9, '#c13828')
    rect(x-3, y-13, 7, 3, ink)
    rect(x-2, y-9, 5, 3, cream)


def house(x, y, workshop=False):
    # Porch, cedar framing and two lantern-lit windows.
    oval(x+3, y-4, 39, 10, '#8fa14a')
    oval(x+5, y-6, 34, 9, '#5f793f')
    rect(x-32, y-27, 65, 24, ink)
    rect(x-30, y-24, 60, 19, '#f6d18a')
    for i in range(-31, 32, 15):
        rect(x+i, y-24, 3, 19, '#77492c')
    for yy in (y-6, y-3):
        rect(x-35, yy, 70, 4, ink)
        rect(x-34, yy, 68, 2, '#c3894c')
        rect(x-33, yy, 67, 1, '#ffde94')
    rect(x+8, y-22, 15, 19, '#af633a', ink)
    window(x+10, y-21, 11, 11)
    rect(x+9, y-9, 5, 3, '#ffc461')
    window(x-26, y-22, 22, 14)
    if workshop:
        # Apricot canvas awning, market counter, suspended glass bell.
        for i in range(6):
            a = x-33+i*6
            col = '#ffd66c' if i%2 else '#fff4c6'
            rect(a, y-23, 6, 6, col)
            oval(a+2, y-17, 3, 2, timber)
            oval(a+2, y-18, 3, 2, col)
        rect(x-33, y-11, 37, 7, '#80472b', ink)
        for i in range(7):
            rect(x-32+i*5, y-9, 3, 4, '#bd8050')
        rect(x-35, y-11, 40, 2, '#efbd73', ink)
        for i, c in enumerate(['#eb7141','#5b936a','#de973b','#b5442e']):
            oval(x-27+i*8, y-13, 3, 2, c, ink)
        rect(x+35, y-24, 2, 12, '#5d433b')
        oval(x+35, y-15, 6, 5, '#298486', '#244e51')
        oval(x+34, y-15, 4, 4, '#58c7b3')
        rect(x+32, y-18, 3, 2, '#ccf8ed')
        rect(x+31, y-11, 9, 1, '#244e51')
        rect(x+35, y-10, 2, 3, '#824537')
        d.point((x+36, y-10), '#ffd075')
        poly([(x+35,y-8),(x+40,y-9),(x+45,y+1),(x+39,y+2)], '#e05a32', '#923529')
        line([(x+38,y-6),(x+40,y-3)], '#ffce66')
        line([(x+43,y-13),(x+46,y-11)], cream, 2)
        line([(x+43,y-17),(x+47,y-18)], cream, 2)
    # The ridge caps have a different pitch to the four runs of tiles.
    colors = (['#264e42','#356751','#58904e','#86b74a','#bed761'] if workshop else
              ['#752e2a','#aa4028','#cb5330','#ef8046','#ffb760'])
    for j in range(5):
        yy = y-47+5*j
        w = 28+2*j
        rect(x-w-1, yy, w*2+3, 7, colors[0])
        for k in range(-w, w, 7):
            width = min(w-k+1, 7)
            rect(x+k, yy, width, 5, colors[1])
            rect(x+k, yy, max(1, width-1), 4, colors[2])
            rect(x+k, yy, min(width, 3), 4, colors[3])
            rect(x+k, yy, min(width, 2), 1, colors[4])
    rect(x-31, y-50, 63, 5, colors[1], ink)
    rect(x-30, y-49, 61, 1, colors[4])
    rect(x-39, y-23, 79, 3, ink)
    rect(x-39, y-24, 79, 1, colors[3])
    for dx in (-1,1):
        line([(x+dx*30,y-48),(x+dx*39,y-24)], ink, 3)
        line([(x+dx*30,y-48),(x+dx*39,y-24)], colors[3], 1)
    # Gable and vent over the front door.
    x += 15 if not workshop else -11
    poly([(x-12,y-22),(x,y-34),(x+12,y-22)], '#fed788', ink)
    rect(x-1, y-31, 3, 9, timber)
    if workshop:
        oval(x, y-27, 3, 3, '#544439', ink)
        rect(x-1, y-29, 3, 2, '#ffc352')
        rect(x, y-29, 1, 4, '#ffeb8e')
    line([(x-15,y-21),(x,y-37),(x+15,y-21)], ink, 5)
    line([(x-15,y-22),(x,y-38),(x+15,y-22)], colors[3], 3)
    line([(x-15,y-23),(x,y-39),(x+15,y-23)], colors[4])
    if not workshop:
        # Ivy trails across the eaves, with a few late hydrangeas.
        for i in range(18):
            ox, oy = x-47+ri(-2, 4), y-28+i
            oval(ox, oy, 2, 2, pick(['#245940','#298165','#6e9b46']))
            rect(ox-1, oy-1, 2, 1, '#a5bb57')
            if i%4 == 2:
                rect(ox+1, oy, 2, 2, '#ffd7d5')
        for i in range(8):
            ox, oy = x-43+i*2, y-5+ri(-1, 1)
            oval(ox, oy, 3, 3, '#315c39')
            rect(ox-2, oy-2, 3, 2, '#929ace')
            rect(ox, oy-3, 2, 2, '#d9d4ff')
        x -= 33
        rect(x, y-57, 10, 16, '#b17250', ink)
        rect(x+1, y-54, 5, 11, '#e8a872')
        for j in (y-47,y-51,y-55):
            rect(x+1, j, 8, 1, '#8c5a40')
        rect(x-2, y-58, 14, 5, '#d98657', ink)
        rect(x-1, y-57, 11, 1, '#ffdc89')
        mailbox(x+62, y-1)


def deck(x, y):
    oval(x+5, y-4, 42, 10, '#629458')
    poly([(x-25,y-24),(x+39,y-24),(x+48,y-4),(x-32,y-4)], '#b07142', ink)
    for i in range(11):
        a = x-25+6*i
        b = x-32+7*i
        col = pick(['#f3bb70','#dfa360','#c68d52'])
        poly([(a,y-24),(a+5,y-24),(b+6,y-4),(b,y-4)], col, timber)
        rect(a+2, y-21, 1, 1, ink)
        rect(b+3, y-7, 1, 1, ink)
    rect(x-33, y-5, 82, 5, timber, ink)
    rect(x-32, y-5, 79, 1, '#f9ce7a')
    rect(x-31, y-19, 73, 3, timber, ink)
    rect(x-31, y-20, 73, 1, '#ffc582')
    for dx in (-31, -8, 18, 43):
        rect(x+dx-2, y-24, 5, 13, '#9c5839', ink)
        oval(x+dx, y-24, 3, 2, '#ffcb8b', ink)
        rect(x+dx-1, y-22, 1, 10, '#e79b58')
    for dx in (-27, 40):
        rect(x+dx-2, y-8, 6, 12, timber, ink)
        oval(x+dx, y-9, 3, 2, '#e0a463', ink)
        rect(x+dx-1, y-6, 1, 9, '#f4b970')
    # Bench, post box, flower basket and a string of nautical flags.
    rect(x-8, y-15, 26, 12, ink)
    for j in (-14,-11,-8):
        rect(x-7, y+j, 24, 2, '#edac5d')
    rect(x-5, y-5, 20, 2, '#c38348')
    mailbox(x-19, y-4)
    rect(x+24, y-12, 11, 9, '#c75937', ink)
    oval(x+29, y-12, 6, 3, '#428458', moss)
    patch(x+29, y-15, 6, '#ff8263')
    for dx in (-31, 43):
        rect(x+dx-1, y-43, 3, 29, '#784931', ink)
        rect(x+dx-1, y-42, 1, 27, '#ffbe63')
        oval(x+dx, y-44, 2, 2, '#ffc250', ink)
    rope = curve([(x-31,y-41),(x+4,y-34),(x+43,y-41)])
    line(rope, ink, 2)
    for i, col in enumerate(['#de5135',cream,'#278991','#ffaa43','#e5553c',cream,'#278991']):
        u, v = rope[11+16*i]
        poly([(u-4,v+1),(u+4,v+1),(u,v+9)], col, '#875535')


def lighthouse(x, y):
    # Masonry in concentric rings around the foot of the tower.
    oval(x, y-9, 36, 13, '#8e7252')
    oval(x, y-11, 36, 13, '#caa371')
    for i in range(24):
        a = i*pi/12
        oval(x+round(31*cos(a)), y-11+round(10*sin(a)), 4, 2,
             pick(['#ead6ae','#f1c993','#efdfbe']))
    for dx in (-26, 26):
        rect(x+dx-1, y-33, 2, 26, '#624038')
        oval(x+dx, y-31, 2, 2, '#ffcf5b', ink)
        poly([(x+dx,y-30),(x+dx+10,y-31),(x+dx+8,y-27),(x+dx+11,y-23),
              (x+dx,y-21)], '#ef5c31' if dx < 0 else '#198880', '#603d32')
    # Round, tapering tower, three bands, a metal gallery and lantern room.
    wall = ['#ffedb9','#fffce0','#dcc7aa','#a4816b']
    red = ['#ed6432','#ffa14d','#bd452d','#9f372e']
    for j in range(39):
        y0, half = y-48+j, 9+j//6
        c = red if 11 <= j < 22 else wall
        rect(x-half, y0, half*2+1, 1, ink)
        rect(x-half+2, y0, 2*half-3, 1, c[0])
        rect(x-half+3, y0, 5, 1, c[1])
        rect(x+half-7, y0, 4, 1, c[2])
        rect(x+half-3, y0, 2, 1, c[3])
    for j in (-44,-34,-23):
        rect(x-3, y+j, 4, 6, '#416271', ink)
        rect(x-2, y+j+1, 1, 3, '#abcdd0')
    rect(x-16, y-11, 33, 4, '#91503a', ink)
    rect(x-15, y-10, 30, 1, '#c47840')
    oval(x, y-16, 4, 3, '#80513c', ink)
    rect(x-4, y-16, 9, 9, '#784933', ink)
    rect(x-2, y-16, 2, 7, '#ba7643')
    rect(x-13, y-50, 27, 4, '#466473', '#25394a')
    rect(x-10, y-63, 21, 14, '#f38824', ink)
    oval(x, y-56, 7, 5, '#ffd04a')
    oval(x, y-56, 4, 5, '#fff797')
    for i in (-9,-5,5,9):
        rect(x+i, y-62, 1, 12, ink)
    for i in range(-12, 13, 4):
        rect(x+i, y-53, 1, 5, '#293f4b')
    rect(x-13, y-54, 27, 2, '#273f4b')
    oval(x, y-62, 10, 5, '#c84130', ink)
    oval(x-3, y-64, 5, 2, '#f48339')
    rect(x-12, y-62, 25, 2, '#813127', ink)
    rect(x-1, y-70, 3, 6, ink)
    oval(x, y-71, 2, 2, '#ffd962', ink)
    star(x, y-57)


def rock(x, y, w, beach=False):
    h = w*3//4
    ridge = [(x-w, y-1), (x-w+2, y-h), (x, y-h-2), (x+w-2, y-h+1),
             (x+w, y+1), (x, y+3)]
    oval(x, y+1, w+3, h//2+1, '#d19961' if beach else '#2b9197')
    poly(ridge, '#766755', '#574a46')
    poly(ridge[1:4]+[(x+3, y-2), (x-w+1, y-3)], '#aca078')
    line(ridge[1:3], '#f1ca88')
    line([(x-w+3, y-h+1),(x-w+1, y-3),(x+1,y-3)], '#cead79')
    line([(x+w-3, y-h+1), (x+w, y), (x+1,y+2)], '#5b5551', 2)
    if not beach:
        rect(x-w, y+3, w+1, 1, '#d3f6d7')


def pool(x, y):
    y -= 13
    oval(x, y+2, 36, 14, '#ae7853')
    for i in range(11, 20):
        a = pi*i/10
        rock(x+round(29*cos(a)), y+round(13*sin(a)), ri(5, 11), True)
    oval(x+2, y, 30, 12, '#d9f2ce')
    oval(x, y+1, 27, 10, '#6ec8ae')
    oval(x, y, 23, 8, '#2e9ea7')
    for _ in range(14):
        rect(x+ri(-20, 17), y+ri(-6, 5), ri(1, 7), 1,
             pick(['#68d6b6','#207591','#c0f1d0']))
    for i in range(10):
        a = pi*i/9
        rock(x+round(29*cos(a)), y+round(13*sin(a)), ri(4, 8), True)
    star(x-6, y-4, 2)
    star(x+12, y+1, 1)
    # A coral star at the edge marks the rock pools.
    angles = [-pi/2+i*pi/5 for i in range(10)]
    sx, sy = x-22, y-10
    for r, c in [(13, '#a34a2b'),(10, '#ff7441')]:
        poly([(sx+round(cos(a)*(r if not i%2 else r*.45)),
               sy+round(sin(a)*(r if not i%2 else r*.45))) for i, a in enumerate(angles)], c)
    for i in range(0, 10, 2):
        a = angles[i]
        rect(sx+round(cos(a)*4), sy+round(sin(a)*4), 2, 2, '#ffdc87')


def boat(x, y):
    oval(x, y+4, 17, 3, '#389c9e')
    rect(x-20, y+2, 44, 1, '#cef1de')
    poly([(x-16,y-4),(x+18,y-4),(x+9,y+4),(x-10,y+4)], '#99402d', ink)
    rect(x-16, y-4, 34, 2, '#763f2d')
    rect(x-13, y-2, 27, 2, '#ffcc79')
    rect(x-2, y-30, 2, 26, '#823e2f')
    poly([(x-4,y-26),(x-4,y-6),(x-14,y-6)], '#ffefbb', '#9c6a3f')
    poly([(x+1,y-25),(x+14,y-6),(x+1,y-6)], '#fffde0', '#966947')
    line([(x+3,y-19),(x+3,y-7),(x+11,y-7)], '#f8d998', 2)
    poly([(x-1,y-30),(x-12,y-30),(x-1,y-25)], '#ec5131', '#913829')
    rect(x+21, y+5, 8, 1, '#e8f6d0')


def compass(x, y):
    # Brass mariner's rose. The vermilion ray is north.
    for r, c in [(20,'#275d69'), (19,'#ffdc84'), (18,'#fff7b4'), (17,'#bd7346'), (16,'#fff3c5'), (14,'#e7c388')]:
        oval(x, y, r, r, c)
    for i in range(24):
        t = i*pi/12
        d.point((x+round(sin(t)*15),y+round(cos(t)*15)), '#925834')
    def point(a, radius):
        return x+round(radius*sin(a)), y-round(radius*cos(a))

    for i in range(8):
        a = i*pi/4
        r = 25 if not i%2 else 14
        tip = point(a, r)
        poly([point(a-pi/8, 6), tip, point(a+pi/8, 6), (x,y)], '#f37a3e' if not i else '#376970', '#5c4535')
        line([tip, (x,y)], '#a73529' if not i else '#243d4d')
        poly([point(a+pi/8, 5), point(a, r-4), (x,y)], '#ffab64' if not i else '#fff4c4')
    oval(x, y, 4, 4, '#ed9b45', ink)
    rect(x-2, y-2, 3, 2, cream)


def gull(x, y, w):
    wings = [(x-w,y-2), (x-w//2,y-3), (x,y), (x+w//2,y-4), (x+w,y-4)]
    line([(a,b+1) for a,b in wings], '#327483', 2)
    line(wings, '#fffde5', 2)


def paint():
    paint_coast()
    for x, y, n, w, h in [(60,5,19,60,15),(163,14,26,55,17),(258,1,20,53,25),
                         (204,59,24,52,13),(146,64,12,27,36),(10,80,23,14,68),
                         (41,137,15,23,20),(5,198,17,11,61),(6,268,14,15,24),
                         (107,277,9,21,8),(167,292,9,17,12),(353,21,8,10,19)]:
        coppice(x, y, n, w, h)
    for xy in [(167,80),(113,95),(36,180),(130,144),(147,134),(250,63),(233,68),
               (124,235),(279,228),(278,249),(148,195),(127,291),(267,291),(5,290),
               (333,40),(19,57),(281,45),(331,72),(39,229),(107,210)]:
        tree(*xy, ri(7, 10), True)
    fence(24, 44, 4)
    fence(258, 56, 4)
    fence(350, 48, 3, 3)
    fence(19, 213, 4)
    fence(100, 209, 3, 3)
    fence(288, 217, 5, 3)
    for xy in [(93,135),(55,169),(147,153),(258,70),(351,66),(99,233),(20,224),
               (34,78),(122,67),(152,237),(103,276),(147,269),(251,209),(275,239),
               (302,239),(252,283),(127,292)]:
        patch(*xy, ri(6, 12), pick(['#798dee','#ff8a87','#ff852c',cream]))
    # Six trails. The top-left branch skirts the promenade without a junction.
    track([(313,66),(270,72),(234,77),(215,86),(208,101),(201,133)])
    track([(202,143),(247,166),(278,186),(305,207),(345,227),(359,232)])
    track([(220,143),(221,175),(240,196),(240,215),(215,239),(210,245)])
    track([(73,70),(92,128),(94,163),(117,184),(126,203),(148,225),(178,245)])
    track([(68,223),(106,236),(134,253),(173,261),(195,258)])
    track([(206,258),(246,262),(284,272),(306,262),(327,239),(362,231)])
    for tx, ty, r in [(21,29,10),(116,43,13),(143,27,15),(208,52,13),
                      (282,17,11),(21,119,12),(18,171,13),(132,138,9),
                      (148,154,10),(207,16,13),(8,275,10),(156,285,12),
                      (20,266,14),(361,42,9),(279,254,9),(263,246,11)]:
        pine(tx, ty, r)
    for xx, yy in [(50,158),(92,267),(127,158),(158,60),(284,37),(138,101),
                   (261,221),(247,273),(25,152),(143,269),(115,271),(329,39)]:
        patch(xx, yy, 10, pick(['#ff7a65','#9ca4df','#f8ae36']))
    tree(161, 209, 14)
    tree(173, 214, 7, True)
    patch(160, 211, 10, '#ef717c')
    patch(343, 207, 6, '#f9b661')
    for x, y, w in [(399,109,5),(389,111,4),(417,172,9),(405,178,5),(380,314,11),
                    (397,317,6),(416,335,5),(354,326,4),(99,323,10),(81,326,7),(111,326,5),
                    (132,339,4),(35,328,3)]:
        rock(x, y, w)
    for x, y, w in [(325,283,4),(304,288,7),(392,258,4),(257,292,5),(351,199,4)]:
        rock(x, y, w, True)
    compass(404, 40)
    boat(284, 153)
    gull(336, 148, 7)
    gull(353, 140, 5)
    gull(365, 149, 4)
    garden(73, 76)
    house(313, 72)
    house(68, 233, True)
    deck(196, 148)
    lighthouse(206, 269)
    pool(362, 241)
    source = sheet.resize((W*2, H*2), Image.Resampling.NEAREST)
    source.save(OUT, lossless=True, method=6)
    print(OUT.name, source.size, OUT.stat().st_size)


if __name__ == '__main__':
    paint()
