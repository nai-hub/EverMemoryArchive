"""Local southward pose sheets. Work at 3 artwork pixels/unit before each independent export."""
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageChops
from hashlib import sha256
from pathlib import Path
from math import cos, sin, pi
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / 'tmp/pixel_chars/ema-trio/raw'
PEOPLE = ('sage', 'star', 'tide', 'whale')
HASHES = dict(sage='8935ddbc9df67853', star='68fcf0117ed7254b', tide='db128376c57c993d')
SCALE = 3
X = 120
W = 2 * X
TOP = 16
# 320 high in the standing drawing. The forward shoe is planted for 4 poses.
SOLES = (323, 315, 307, 299, 291, 289, 293, 307)
FOOT_X = (16, 16, 16, 16, 16, 14, 13, 14)
SWING = (1, .78, .12, -.7, -1, -.78, -.12, .7)
BOB = (1, 3, -1, -2, 1, 3, -1, -2)
HEM = dict(sage=269, star=265, tide=274, whale=274)
R = Image.Resampling


def point(x, y):
    return (round((x + X) * SCALE), round((y + TOP) * SCALE))


def polygon(pts):
    return [point(*p) for p in pts]


def blank():
    return Image.new('RGBA', (W * SCALE, (334 + TOP) * SCALE))


def cut(im, path):
    mask = Image.new('L', im.size)
    ImageDraw.Draw(mask).polygon(polygon(path), 255)
    piece = im.copy()
    piece.putalpha(ImageChops.darker(piece.getchannel('A'), mask))
    return piece


def source(key):
    name = 'tide' if key == 'whale' else key
    path = RAW / (name + '-design.jpg')
    if not sha256(path.read_bytes()).hexdigest().startswith(HASHES[name]):
        raise ValueError(f'Unexpected local drawing: {path.name}')
    result = standing_art(path)
    if key == 'whale':
        dress_whale(result)
    return result


def standing_art(path):
    rgb = Image.open(path).convert('RGB')
    r, g, b = rgb.split()
    excess = ImageChops.subtract(ImageChops.darker(r, b), g)
    alpha = excess.point(lambda n: 255 if n < 48 else 0).filter(ImageFilter.MinFilter(5))
    rgb.putalpha(alpha)
    rgb = rgb.crop(alpha.getbbox())
    w = round(320 * SCALE * rgb.width / rgb.height)
    result = blank()
    result.alpha_composite(rgb.resize((w, 320*SCALE), R.LANCZOS), (X*SCALE-w//2, TOP*SCALE))
    return result


def dress_whale(im):
    """A new maid costume, alice band and wave brooch based on the local blue-haired portrait."""
    a = np.array(im)
    r, g, b, _ = a.astype(float).transpose(2, 0, 1)
    y, x = np.mgrid[:im.height, :im.width] / SCALE
    x -= X
    y -= TOP
    value = np.clip((g-55) / 180, 0, 1)
    hair = (y < 135) & (b > r) & (b > g) & (g > 75)
    for channel, stops in enumerate([[43, 82, 126, 182, 238], [51, 95, 151, 206, 246], [98, 155, 218, 246, 255]]):
        a[:,:,channel][hair] = np.interp(value, [0,.32,.66,.86,1], stops)[hair]
    eyes = (y > 87) & (y < 107) & (abs(x)>14) & (abs(x)<30) & (b>r)
    a[:,:,1][eyes] = np.minimum(255,g[eyes]*1.34)
    skirt = (b>g) & (b>r) & (y>132) & (y<281)
    for ch, tone in enumerate([.68, .73, .88]):
        a[:,:,ch][skirt] = a[:,:,ch][skirt]*tone
    im.paste(Image.fromarray(a))
    d = ImageDraw.Draw(im)
    def poly(pts, c, edge=None, w=1):
        d.polygon(polygon(pts), c)
        if edge: line(pts+[pts[0]], edge, w)
    def line(pts, c, w=1):
        d.line(polygon(pts), c, width=max(1,round(SCALE*w)), joint='curve')
    def dot(x,y,rx,ry,c,edge=None):
        d.ellipse([point(x-rx,y-ry),point(x+rx,y+ry)], c, edge, width=SCALE)
    # Individually shaded pleats and the gathered lace edge.
    ink, shade, light, white = '#454676','#a0acd6','#eaeeff','#fffdf8'
    poly([(-28,199),(-39,231),(-48,255),(-41,265),(-19,269),(0,270),(20,269),
          (43,263),(47,255),(35,217),(27,198)], shade, ink, 2)
    for i in range(-5,6):
        x = i*8.6
        bottom = 265-(x/14)**2
        dot(x,bottom,5.6,6,light,ink)
        dot(x,bottom+1,2.5,2,white)
    poly([(-29,197),(-37,231),(-48,254),(-33,259),(-18,261),(2,263),(21,261),(44,255),
          (36,227),(28,198)],light,ink,1.4)
    for x in [-24,-15,-7,9,17,24]:
        poly([(x,204),(x*1.14,217),(x*1.58,259-abs(x)*.13),
              (x*1.24,250),(x*.98,219)],'#c6ceeb')
        line([(x,211),(x*1.24,234),(x*1.36,249)],white,1.7)
    line([(-44,251),(-19,257),(1,258),(25,256),(43,251)],'#8498cb',1.1)
    for sign in [-1,1]:
        def side(pts): return [(sign*x,y) for x,y in pts]
        poly(side([(37,129),(29,130),(17,162),(22,192),(32,195),(29,163)]),light,ink,1.7)
        line(side([(33,132),(24,161),(27,187)]),white,3)
        poly(side([(6,151),(22,147),(27,152),(25,166),(14,164),(3,159)]),'#31416e','#172443',1.5)
        poly(side([(6,154),(22,151),(22,158)]),'#566ba0')
        poly(side([(3,158),(18,174),(14,173),(7,182),(1,160)]),'#2a3964','#19284e',1)
        for k in range(3):
            a1, h = 26+4*k, 166-10*k
            dot(sign*a1,h,3.2,4,white,shade)
    poly([(-32,192),(-12,194),(30,191),(30,202),(0,204),(-31,202)],white,ink,1.4)
    line([(-31,199),(0,201),(30,198)],shade,1)
    dot(0,157,6,6,'#e4af68','#483360')
    dot(0,156,4,4,'#5cbde2','#205280')
    dot(-1,155,2,2,white)
    # Blue side locks, swept to the right and a pair of ribbons under the cap.
    for s in (-1,1):
        def side(pts): return [(s*x,y) for x,y in pts]
        poly(side([(59,69),(74,88),(75,110),(70,135),(54,151),(59,136),(47,145),
                   (55,129),(50,132),(58,111)]),'#7796d6',ink,1.6)
        line(side([(65,91),(68,108),(62,129),(56,135)]),'#b3dafa',2)
        line(side([(69,114),(67,131),(60,140)]),'#536daf',1.8)
        poly(side([(61,58),(79,48),(75,61),(83,68),(66,70),(77,84),(67,82),(60,73)]),
             '#354372','#212647',1.6)
        line(side([(61,61),(75,53),(68,61)]),'#6f82b1',2)
    # Cut fringe and long layered sidelocks in the portrait palette.
    for i in range(10):
        x = i*7.5-36
        y = 82-abs(x)*.18+2.2*cos(i*7.7)
        poly([(x-7,43+i%2*6),(x+5,47),(x+10,y-6),(x+7,y+1),(x+3,y),(x-2,y-4),(x-5, y+1)],
             ['#89a5df','#86a0df','#7e9ad9','#899fdd'][i%4])
        line([(x-3,51+i%3*6),(x+1,y-5),(x+1.5,y),(x+6,y)],'#5269a3',1)
        line([(x-5,55),(x,57+i%4),(x+3,55+i%4)],'#b8d7fd',2)
    for s in [-1,1]:
        def side(pts): return [(x*s,y) for x,y in pts]
        poly(side([(51,93),(66,99),(65,115),(67,138),(57,157),(58,144),
                   (45,151),(50,141),(44,135),(49,127),(48,115)]),'#6b87c8',ink,1.3)
        poly(side([(48,96),(56,99),(58,132),(48,142),(52,127)]),'#9ab5ea')
        line(side([(59,115),(60,133),(55,140)]),'#b5cdf1',2)
    def arc(t,thick=0):
        return ((62+thick)*sin(t),71-(57+thick)*cos(t))
    ts=[-1.36+i*2.72/48 for i in range(49)]
    line([arc(t,0) for t in ts],ink,10)
    line([arc(t,1) for t in ts],white,6)
    for i in range(13):
        t=-1.26+i*.21
        poly([arc(t-.125,4),arc(t-.113,15),arc(t-.155,19),arc(t-.10,23),
              arc(t+.04,22),arc(t+.138,18),arc(t+.1,11),arc(t+.108,4)],light,ink,1.45)
        poly([arc(t-.112,18),arc(t-.008,5),arc(t+.042,5),arc(t+.094,20),
              arc(t+.073,14),arc(t-.03,20)],'#c2cce6')
        line([arc(t-.105,20),arc(t,21),arc(t+.079,19)],white,2)
    line([arc(t,5) for t in ts],'#818bb6',1.6)
    # Tiny enamel whale and tail.
    poly([(38,70),(47,66),(52,68),(55,73),(60,67),(59,76),(52,78),(46,82),
          (38,81),(33,76)],'#8acfea',ink,1.6)
    line([(35,76),(40,79),(47,79),(52,76)],white,2)
    dot(40,73,1.5,1.5,'#242447')
    line([(45,64),(42,60),(39,61)],white,2)


def limbs(im, key):
    # Joint seams follow the actual sleeve and skirt outline of each supplied standing drawing.
    seam = {
        'sage': [(46,133),(44,153),(42,175),(43,190),(48,202),(47,213),(46,235)],
        'star': [(35,138),(34,157),(34,177),(36,188),(41,200),(53,214),(62,237)],
        'tide': [(38,129),(37,151),(35,170),(35,189),(44,202),(53,223),(58,235)]
    }['tide' if key == 'whale' else key]
    arms = []
    for sign in [-1,1]:
        shape = seam + [(91,235),(91,133)]
        if key=='sage':
            shape = [(46,145),(42,166),(41,188),(44,206),(52,216),(53,234),
                     (91,234),(91,178),(65,169),(59,147)]
        arms.append(cut(im,[(sign*x,y) for x,y in shape]))
    body = im.copy()
    mask = body.getchannel('A')
    for arm in arms:
        remove = arm.getchannel('A')
        mask = ImageChops.subtract(mask, remove)
        # Let the textured shoulder overlap the sleeve cap, with no duplicate cuff.
        y = point(0, 160)[1]
        mask.paste(body.getchannel('A').crop((0, 0, im.width, y)), (0,0))
    body.putalpha(mask)
    hem = HEM[key]
    # Trim the two legs along the true hem edge, keeping the dark outline.
    edge = {'star':[(0,273),(15,272),(27,267),(34,263)],
            'sage':[(0,274),(20,277),(30,271),(34,268)],
            'tide':[(0,277),(17,282),(30,281),(34,278)]}
    boundary = edge['tide' if key=='whale' else key]
    path = [(0,-15),(-99,-15),(-99,hem),(-36,hem)]+[(-x,y) for x,y in reversed(boundary)]
    body = cut(body,path+boundary+[(36,hem),(99,hem),(99,-15)])
    shoes = []
    for sign in [-1,1]:
        # Knee and ankle are separate from the torso. Behind the hem they join a shaded upper leg.
        path = [(1,320),(1,289),(10,hem+2),(27,hem),(27,288),(35,320)]
        shoe = cut(im,[(sign*x,y) for x,y in path])
        if key=='whale':
            rgb=np.array(shoe)
            r,g,b,a=rgb.transpose(2,0,1)
            yy=np.arange(rgb.shape[0])[:,None]/SCALE-TOP
            sock=(yy>287)&(yy<301)&(r>155)&(g>138)
            rgb[sock,:3]=[75,88,136]
            shoe=Image.fromarray(rgb)
        shoes.append(shoe)
    return body, arms, shoes


def pose(parts, key, n):
    body, arms, shoes = parts
    picture = blank()
    bob = BOB[n]
    sway = (0,-2,-3,-2,0,2,3,2)[n]
    # Offset the paired heel contacts by half a cycle. Plant the support shoe in world space.
    for i,s in enumerate((-1,1)):
        k = (n+i*4)%8
        sole=SOLES[k]
        dx,dy=FOOT_X[k]*s,sole-320
        leg=blank()
        d=ImageDraw.Draw(leg)
        ink='#9d5650'
        skin='#ffddbd' if k in [0,1,2,7] else '#f0ad92'
        knee=(dx,sole-39)
        d.polygon(polygon([(s*19+sway-10,246+bob),(s*19+sway+10,246+bob),
                           (knee[0]+9,knee[1]+10),(knee[0]-9,knee[1]+10)]),skin,ink,width=4)
        # Build the exposed calf, then place the unscaled shoe artwork over it.
        d.ellipse([point(dx-9,sole-46),point(dx+9,sole-30)],skin,outline=ink,width=3)
        leg.alpha_composite(shoes[i],(round((dx-s*18)*SCALE),round(dy*SCALE)))
        if k in [4,5,6]:
            leg=ImageEnhance.Brightness(leg).enhance(.86 if k==5 else .91)
        picture.alpha_composite(leg)
    for i,s in enumerate((-1,1)):
        # The hand opposite to the leading foot comes forward. Rotate each arm at its shoulder.
        angle = (-4 + 6*SWING[n]*s)*s
        forward=SWING[n]*s
        arm=arms[i].rotate(angle,R.BICUBIC,center=point(40*s,152))
        if forward<0: arm=ImageEnhance.Brightness(arm).enhance(1+.1*forward)
        picture.alpha_composite(arm,(round(sway*SCALE),round((bob+forward*4)*SCALE)))
    # Raglan sleeves meet the existing shoulder seam with no doubled hands.
    picture.alpha_composite(body,(sway*SCALE,bob*SCALE))
    return picture


def resample(im, size):
    # Downsample from the detailed masters for every size, never from another trial sheet.
    factor=(size*53/64)/(320*SCALE)
    pic=im.resize((round(im.width*factor),round(im.height*factor)),R.LANCZOS)
    # Sharpen RGB only in the interior. Never sharpen the silhouette against the zero matte.
    interior=pic.getchannel('A').filter(ImageFilter.MinFilter(3))
    pic.paste(pic.filter(ImageFilter.UnsharpMask(1.0,76,5)),(0,0),interior)
    rgba=np.array(pic)
    rgba[rgba[:,:,3]<88]=0
    rgba[:,:,3]=np.minimum(255,rgba[:,:,3].astype(float)*1.25)
    pic=Image.fromarray(rgba)
    frame=Image.new('RGBA',(size,size))
    frame.alpha_composite(pic,((size-pic.width)//2,15*size//16-round((320+TOP)*SCALE*factor)))
    return frame


def sheets(name):
    standing=source(name)
    parts=limbs(standing,name)
    walk=[pose(parts,name,n) for n in range(8)]
    for size in [128,192,256]:
        yield f'{name}-{size}-idle', resample(standing,size)
        strip=Image.new('RGBA',(size*4,size*2))
        for n,im in enumerate(walk):
            strip.paste(resample(im,size),(n%4*size,n//4*size))
        yield f'{name}-{size}-walk',strip
