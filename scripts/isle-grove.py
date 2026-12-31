"""Make the indexed Tidewatch grove from original, grid-sized brush marks.
Run with Python 3 + Pillow. The only runtime asset is grove-atlas.js.
"""
from pathlib import Path
from random import Random
from math import sin, cos, tau, pi
from itertools import groupby
import base64, json
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT/'dist/isle-spring'
OUT.mkdir(parents=True, exist_ok=True)
INK = [(0,0,0)]
def palette(codes):
    result = []
    for s in codes.split():
        rgb = tuple(bytes.fromhex(s))
        if rgb not in INK: INK.append(rgb)
        result.append(INK.index(rgb))
    return result

sakura = palette('814962 ac5374 d05d80 e9778d f693a1 ffaeba ffc5c3 ffdbce fff1dc fffbea')
maple = palette('234e51 26645c 30785b 37925b 54aa58 76be54 9ccc56 badf62 d5ed7c f0fa9c')
tea = palette('21485c 20545a 236a62 26866c 379c6c 5faf63 83c469 9eda72 bce878 e3f493')
bark = palette('422d43 593346 754152 90505a a95f57 c47b5b e6a271 f9cf8b')
fern = palette('34514d 377253 529249 74af43 95c742 b7dc54 e2e975 f6ffae')
rock = palette('475165 606879 75858c 91a5a7 b1bdb5 c4d4c0 e6e4c6 fef4ce')
daisies = [palette(p) for p in ('b96d4f f7b645 f1cf84 ffe5a0 fff4c5 ffffee', 'bd5165 d5474a f87453 ff9476 ffc58c ffe683', '73528f 8b61ba 9f8add a9a8ff d9daff fffff6', 'ab4b76 d44e77 f47793 ffadad ffd0b8 fff4b8', 'cc7236 f39b12 ffbc13 fdd32d ffe671 fffcb5')]

# Silhouettes traced one branch at a time. The gaps are intentional.
def trunk(d, r):
    def poly(c, pts): d.polygon(pts, bark[c])
    def line(c, pts): d.line(pts, bark[c])
    poly(0, [(70,136),(76,129),(79,121),(78,115),(74,107),(65,102),(54,98),(45,91),(36,88),(27,82),(23,73),(29,74),(33,81),(41,84),(49,84),(46,79),(47,70),(51,75),(52,81),(58,88),(71,93),(75,88),(76,76),(68,53),(79,60),(85,79),(85,89),(93,92),(101,88),(113,86),(122,80),(128,67),(128,81),(121,89),(112,94),(103,96),(96,102),(90,105),(88,112),(89,122),(93,128),(103,134),(108,136),(100,137),(93,135),(90,135),(94,141),(81,138),(74,141),(68,140),(59,141),(63,137),(53,138),(48,137)])
    poly(2, [(56,136),(72,135),(79,123),(79,114),(76,106),(62,99),(55,97),(46,90),(36,87),(29,80),(41,86),(50,85),(52,83),(62,92),(73,95),(78,89),(82,86),(88,94),(97,93),(112,87),(123,81),(116,90),(104,94),(94,101),(88,103),(85,113),(88,123),(91,128),(101,136),(91,133),(84,127),(88,136),(78,135),(68,139),(69,136)])
    poly(3, [(65,137),(76,132),(80,124),(80,114),(77,106),(71,102),(54,94),(46,89),(52,89),(64,96),(79,101),(85,107),(83,115),(84,125),(82,132),(73,137)])
    poly(4, [(69,137),(78,130),(80,122),(81,115),(79,109),(81,110),(83,116),(82,121),(83,126),(79,134)])
    poly(4, [(84,109),(87,100),(100,94),(112,91),(99,96),(91,101),(87,105)])
    poly(1, [(84,129),(85,123),(88,128),(93,132),(100,133),(96,134),(90,133),(86,129),(87,134),(90,138),(84,135)])
    for c, pts in [(5,[(80,118),(80,126),(78,130),(76,133),(73,134)]),(6,[(78,129),(76,133),(74,133)]),(2,[(79,134),(83,129),(83,124)]),(0,[(80,137),(83,134),(83,131)]),(1,[(76,105),(70,99),(61,97)]),(3,[(81,135),(83,133),(82,141)]), (4,[(73,133),(62,136)]),(2,[(81,111),(79,106),(77,104)]),(1,[(85,108),(89,101),(95,99)])]: line(c,pts)
    for x,y in [(70,132),(78,115),(78,120),(84,125),(82,118),(79,103),(85,126),(88,130),(72,138),(91,133),(86,111),(60,97)]:
        d.line([(x,y),(x+r.choice((-1,0,1)),y+r.randint(1,4))],r.choice(bark[1:5]))

# Fan-shaped masses of foliage. These produce broad areas of linked values,
# followed by a few small colour accents, rather than dithering the whole tree.
brushes = [
    [(-9,1),(-7,-2),(-5,-2),(-6,-4),(-3,-4),(-1,-6),(2,-6),(3,-4),(6,-5),(7,-2),(9,-1),(9,2),(6,3),(6,5),(2,4),(0,6),(-3,5),(-5,3),(-8,4)],
    [(-10,2),(-7,-3),(-5,-2),(-5,-4),(-2,-5),(0,-4),(3,-6),(6,-5),(6,-3),(9,-2),(9,2),(5,2),(4,5),(2,4),(0,5),(-5,5),(-7,3)],
    [(-9,3),(-10,1),(-6,-2),(-4,-1),(-5,-4),(-1,-4),(2,-6),(4,-6),(5,-3),(8,-2),(10,1),(8,2),(8,3),(4,3),(2,5),(-2,5),(-4,3),(-7,5),(-7,3)]
]

def tuft(d,r,x,y,a,b,col):
    mask = r.choice(brushes)
    d.polygon([(round(x+dx*a*.106),round(y+dy*b*.18)) for dx,dy in mask],col)


def floret(d,r,x,y,p,i):
    # Five-petal sakura, small side-facing buds and dark stamens.
    if r.random()<.32:
        d.line((x-1,y,x+1,y),p[min(i+2,9)])
        d.point((x,y+1),p[i])
        d.line((x,y-2,x+1,y-2),p[min(i+3,9)])
        return
    for dx,dy in ((0,-2),(-2,-1),(2,-1),(-1,1),(1,1)):
        c = p[min(i+(3 if dy<=-1 else 2),9)]
        d.rectangle((x+dx,y+dy,x+dx+1,y+dy+1),c)
    d.rectangle((x,y-1,x+1,y),p[min(i+2,9)])
    d.point((x,y),p[max(i-1,1)])
    d.point((x+1,y-1),daisies[0][2])


def leaves(d,r,x,y,p,i):
    for dx,dy,a in ((0,0,1),(-2,-2,-1),(2,-1,1)):
        c = p[min(i+(1 if dy==0 else 2),9)]
        d.line((x+dx,y+dy,x+dx+2*a,y+dy-1),c)
        d.line((x+dx+a,y+dy,x+dx+3*a,y+dy-2),c)


def crown(d,r,p,x,y,w,h,lit):
    # Paint in tiers: a deep underside and a hanging scallop, then the sunlit
    # plates. The tiers on the right trail those on the left in the sea breeze.
    def c(i): return p[max(0,min(9,lit+i))]
    tuft(d,r,x,y,w,h,c(-3))
    count = w//2+4
    for j in range(count):
        a = j/count*tau
        u = round(x+cos(a)*w*.79)
        v = round(y+sin(a)*h*.72)
        size = r.randint(4,8)
        tuft(d,r,u,v,size,size*.75,c(-3 if sin(a)>.4 else -2))
        if sin(a)>.35:
            for _ in range(r.randrange(2,6)):
                dx,dy=u+r.randint(-5,5),v+r.randint(3,9)
                d.line((dx,dy,dx+1,dy-1),c(r.choice((-3,-2,-1,0))))
    for j in range(-3,4):
        u = round(x+j*w*.22+r.uniform(-2,2))
        v = round(y+h*(.28-.039*j*j)+r.uniform(-2,3))
        tuft(d,r,u,v,w*.44,h*.59,c(-2 if j>1 else -1))
    for j in range(-3,4):
        u = round(x+j*w*.217+r.uniform(-2,2))
        v = round(y+h*(-.05-.035*j*j)+r.uniform(-2,2))
        tuft(d,r,u,v,w*.38,h*.55,c(-1 if j>2 else 0))
    for _ in range(int(w*.6)):
        dx=r.uniform(-.84,.69)
        u = round(x+dx*w)
        v = round(y+h*(r.uniform(-.78,-.11)+.34*dx*dx))
        tuft(d,r,u,v,r.randint(4,8),r.randint(3,5),c(1 if dx>-.7 else 2))
    for _ in range(int(w*.37)):
        dx=r.uniform(-.78,.45)
        u=round(x+dx*w)
        v=round(y+h*(r.uniform(-.79,-.47)+.35*dx*dx))
        tuft(d,r,u,v,r.randint(3,6),r.randint(2,4),c(2))
    for _ in range(int(w*.91)):
        a=r.uniform(0,tau)
        dx,dy=cos(a)*r.uniform(.4,1.1),sin(a)*r.uniform(.2,1.04)
        u,v=round(x+dx*w),round(y+dy*h)
        i=max(1,min(7,lit-round(1.2*dy+dx)-1))
        if p==sakura:
            if r.random()<.2: leaves(d,r,u,v,maple,r.randint(2,5))
            else: floret(d,r,u,v,p,i)
        else: leaves(d,r,u,v,p,i)

# Placed, overlapping blossom clouds with branches and small gaps between them.
clouds=[(55,67,27,19,3),(105,64,25,20,3),(75,62,22,24,3),(37,61,21,16,4),
        (115,49,22,18,4),(77,32,23,17,5),(95,39,30,19,5),(57,37,22,14,6),
        (47,57,25,16,5),(110,67,23,17,4),(78,55,25,16,6),(91,78,22,14,5),
        (37,79,25,14,4),(126,79,22,15,4),(67,80,21,15,5),(51,91,16,11,4),
        (102,88,17,12,4),(116,96,12,9,3),(76,29,20,13,7),(65,49,16,10,7)]


def bent_trunk(img,r,seed):
    # Bend the main fork. Background remains visible through the boughs.
    plate=Image.new('L',img.size)
    trunk(ImageDraw.Draw(plate),r)
    a=[-6,8,-3,5][seed%4]
    for j in range(70,143):
        offset=round(a*sin(.9*pi*(137-j)/58))
        row=plate.crop((0,j,160,j+1));mask=row.point(lambda p: 255 if p else 0)
        img.paste(row,(offset,j),mask)


def bough(d,p,r,seed):
    # A little upturned twig, framed by overlapping sprays of blossoms.
    sign=1 if seed%2 else -1
    x,y=(87 if sign==1 else 77),104+(seed%3)
    def line(k,points,width):
        d.line([(x+i*sign,y+j) for i,j in points],bark[k],width)
    line(0,[(0,1),(10,0),(17,-4),(22,-11),(31,-13),(36,-16)],3)
    line(2,[(0,-1),(9,-1),(16,-5),(21,-12),(31,-14),(35,-17)],2)
    line(3,[(7,-2),(15,-6),(20,-12)],1)
    line(1,[(15,-6),(14,-13),(9,-17)],2)
    line(1,[(14,-12),(19,-17)],1)
    line(0,[(26,-13),(27,-18),(24,-22)],1)
    for dx,dy in [(11,-18),(28,-18),(34,-17),(24,-13),(13,-12),(38,-18)]:
        u,v=x+dx*sign,y+dy
        if p==sakura:floret(d,r,u,v,p,r.randrange(2,5))
        else:leaves(d,r,u,v,p,r.randrange(2,5))
    if p==sakura:
        for dx,dy in [(17,-4),(30,-9),(33,-9),(11,3),(17,6),(19,6)]:
            u,v=x+dx*sign,y+dy
            d.line((u,v,u+1,v-1),sakura[r.randrange(4,7)])


def tree(p,seed):
    img=Image.new('L',(160,152))
    d=ImageDraw.Draw(img);r=Random(seed)
    for x,y,w,h,i in clouds[:3]: crown(d,r,p,x,y+12,w,h,i-1)
    bent_trunk(img,r,seed)
    for n,(x,y,w,h,i) in enumerate(clouds[3:],3):
        x+=r.randrange(-4,5);y+=r.randrange(-5,5)
        if seed%2==0:
            x=160-x
            y+=round((x-80)*.096)
        if p!=sakura:
            x=round((x-80)*.81+80)
            y=round(14+(y-14)*1.025)
            w=round(w*.9)
        if n in (15,16,17) and seed%3==0: continue
        crown(d,r,p,x,y,w,h,i)
    if seed%4!=2:bough(d,p,r,seed)
    for _ in range(18):
        x=r.randint(52,105); y=r.randint(131,139)
        leaves(d,r,x,y,fern,r.randint(0,3))
    for x,y in ((53,136),(62,132),(84,140),(77,136),(92,137),(96,140)):
        floret(d,r,x,y,sakura if p==sakura else maple,5)
    return img


def colorsheet(sheet):
    sheet=sheet.convert('P')
    sheet.putpalette(sum((list(rgb) for rgb in INK),[]))
    sheet.info['transparency']=0
    return sheet.convert('RGBA')

def bush(i):
    img = Image.new('L',(48,40));d=ImageDraw.Draw(img);r=Random(i+5)
    p=tea if i%2 else maple
    for x,y,w,h,j in [(15,25,10,8,4),(34,21,9,10,4),(22,18,11,10,5),(22,27,11,7,4)]:
        crown(d,r,p,x,y,w,h,j)
    for _ in range(7):
        x=r.randrange(8,41);y=r.randrange(18,31)
        if i in (1,2): floret(d,r,x,y,sakura,4)
        else: leaves(d,r,x,y,fern,4)
    return img


def daisy(d,x,y,p):
    d.line((x-1,y,x-1,y+5),fern[1]);d.line((x,y,x,y+5),fern[3])
    d.line((x-2,y,x+2,y),p[1],3); d.line((x,y-2,x,y+2),p[2],3)
    d.line((x-1,y-1,x+1,y+1),p[4]);d.line((x-1,y+1,x+1,y-1),p[4]);d.point((x,y),daisies[4][2])
    d.line((x-2,y-1,x-1,y-2),p[5]);d.point((x+1,y-2),p[5]);d.point((x+2,y),p[5])


def herbs(i):
    img=Image.new('L',(32,24));d=ImageDraw.Draw(img);r=Random(i)
    if i<5:
        for j in range(23):
            x=r.randint(3,27); y=r.randint(14,21);h=r.randint(3,8);v=r.randrange(-3,4)
            d.line((x,y,x+v,y-h),fern[1]);d.line((x+1,y-1,x+v+1,y-h),fern[r.randrange(3,6)])
        for j in range(6): leaves(d,r,r.randint(6,25),r.randint(15,20),fern,2)
        for x,y in [(5,9),(13,5),(22,8),(26,13),(9,14),(17,11),(20,16)]:
            daisy(d,x+r.randint(-1,1),y+r.randint(-1,1),daisies[0 if r.random()<.32 else i])
    else:
        for j in range(3,4+i%5):
            x=r.randint(9,21);y=r.randint(16,20);h=r.randint(2,6);v=r.randrange(-3,4)
            d.line((x,y,x+v,y-h),fern[2]);d.line((x+1,y-1,x+v+1,y-h),fern[r.randrange(4,7)])
        if i==5: daisy(d,14,13,daisies[0])
        if i==6: daisy(d,19,12,daisies[4])
    return img


def stones(i):
    img=Image.new('L',(48,40));d=ImageDraw.Draw(img);r=Random(i+17)
    def crag(x,y,w,h):
        a,b,c = [r.randint(-2,2) for _ in range(3)]
        def poly(k,ps):d.polygon([(round(x+u*w/32),round(y+v*h/24)) for u,v in ps],rock[k])
        poly(0,[(0,14),(6,3),(15,1),(23,3),(30,10),(32,18),(25,22),(9,23),(0,20)])
        poly(1,[(1,14),(7,4),(15,1),(23,4),(28,10),(30,18),(25,20),(9,22),(1,19)])
        poly(2,[(7,7),(15,5),(20+b,10),(18,18),(11,20),(5,19)])
        poly(3,[(1,15),(8,4),(14,3),(19+b,7),(13,10),(6,16),(1,17)])
        poly(4,[(1,13),(8,3),(14+a,1),(21,2),(25,7),(17,10),(9,10),(4,14)])
        poly(5,[(5,10),(8,3),(14+a,1),(19,2),(12,4),(10,8)])
        poly(6,[(4,11),(8,3),(14+a,2),(14,3),(9,4)])
        poly(3,[(23,14),(26+c,7),(29,12),(30,16),(29,16)])
        poly(2,[(25,4),(22,8),(17,10),(23,10)])
        for _ in range(5):
            px,py=r.randint(6,21),r.randint(5,14)
            d.point((x+round(px*w/32),y+round(py*h/24)),rock[r.randint(2,5)])
    crag(5,3+i*2,35,30-i*2);crag(23 if i%2 else 1,19,18,14);crag(34,22,12,10)
    if i!=2:
        for x,y in ((7,30),(22,33),(13,10),(36,32)):leaves(d,r,x,y,fern,3)
    return img


def write_atlas(img):
    # Runs of 3+ use an extra length byte. The high bit distinguishes them.
    assert len(INK)<128
    runs = bytearray()
    for v, group in groupby(img.tobytes()):
        n=len(list(group))
        while n>=3:
            count=min(255,n);runs.extend([v|128,count]);n-=count
        runs.extend([v]*n)
    raw=base64.b64encode(runs).decode('ascii')
    code = '// Original pixel art. Regenerate with python scripts/isle-grove.py.\n'
    code += 'const palette='+json.dumps([rgb+(0 if i==0 else 255,) for i,rgb in enumerate(INK)],separators=(',',':'))+';\n'
    code += 'const runs=\n' + '+\n'.join("  '"+raw[i:i+160]+"'" for i in range(0,len(raw),160)) + ';\n'
    code += '''export function groveAtlas(){
  const width=640,height=352,data=new Uint8Array(width*height*4),src=atob(runs);
  let p=0;
  for(let i=0;i<src.length;i++){
    const k=src.charCodeAt(i),n=k&128?src.charCodeAt(++i):1;
    for(let j=0;j<n;j++,p+=4)data.set(palette[k&127],p);
  }
  return {width,height,data};
}
'''
    (ROOT/'plugin/workbenches/ema-friends/ui/isle/grove-atlas.js').write_text(code)

if __name__=='__main__':
    atlas=Image.new('L',(640,352))
    for i,p in enumerate([sakura,sakura,sakura,sakura,maple,tea,maple,tea]):
        atlas.paste(tree(p,101+i),(160*(i%4),152*(i//4)))
    for i in range(4):
        atlas.paste(bush(i),(48*i,304));atlas.paste(stones(i),(192+48*i,304))
    for i in range(8):atlas.paste(herbs(i),(384+32*i,304))
    for i in range(8):atlas.paste(herbs(i+8),(384+32*i,328))
    write_atlas(atlas)
    sprite=colorsheet(atlas);bg=Image.new('RGBA',sprite.size,'#b0db77');bg.alpha_composite(sprite)
    bg.resize((1280,704),Image.Resampling.NEAREST).save(OUT/'grove.png')
