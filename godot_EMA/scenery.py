"""Rebuild the native-resolution 960×616 room layers with Pillow. No network."""
from math import pi, sin, cos, hypot, exp
from random import Random
from pathlib import Path
from PIL import Image, ImageDraw, ImageColor, ImageEnhance, ImageFilter, ImageOps, ImageChops

ROOT = Path(__file__).resolve().parent
OUT = ROOT/'game/art/scene'
OUT.mkdir(exist_ok=True)
R = Random(701)
W,H=960,616

def rgb(c): return ImageColor.getrgb('#'+c)
def mix(a,b,f):return tuple(round(x+(y-x)*f) for x,y in zip(a,b))
def save(im,name,n=192):
    a=im.getchannel('A') if 'A' in im.getbands() else None
    im=im.convert('RGB').quantize(n,dither=Image.Dither.NONE).convert('RGBA')
    if a is not None:im.putalpha(a)
    im.save(OUT/(name+'.png'),optimize=True)

def crisp(im):
    return ImageEnhance.Color(im.filter(ImageFilter.UnsharpMask(1,60,6))).enhance(.93)

# The atlas has 8 px gutters. Keep the sunny view continuous through each window.
walls=Image.open(ROOT/'sources/t2i-9ca1631c.png').convert('RGB')
for n,(room,(top,bottom)) in enumerate(zip(('living','bedroom','kitchen'),((2,505),(517,1023),(1036,1535)))):
    scene=Image.new('RGBA',(W,416))
    for side,box in enumerate([(4,top,1369,bottom),(1382,top,2748,bottom)]):
        panel=crisp(walls.crop(box).resize((432,242),Image.Resampling.LANCZOS))
        if side:panel=ImageEnhance.Brightness(panel).enhance(.91)
        # Keep the verticals upright, and align both baseboards with the floor axes.
        for u in range(432):
            v=u if side else 431-u
            y=12+round(v*.375)
            scene.paste(panel.crop((u,0,u+1,242)),(48+432*side+u,y))
    d=ImageDraw.Draw(scene)
    for sign in (-1,1):
        x=480+432*sign
        def rail(offset,color,width):d.line([(480,12+offset),(x,174+offset)],'#'+color,width)
        for shift,color,width in [(0,'432d3b',10),(-1,'a65d40',7),(-4,'f1bb78',2),(2,'744039',2),(239,'4a3035',5),(236,'e3a467',2)]:rail(shift,color,width)
        for cx,cy in [(x,174),(480,12)]:
            d.rectangle((cx-6,cy-3,cx+6,cy+242),'#482e3a')
            d.rectangle((cx-4,cy-3,cx+3,cy+239),'#92523d')
            d.line((cx-4,cy-2,cx-4,cy+239),'#d28752',2)
            for y in [cy,cy+220]:
                d.rectangle((cx-7,y,cx+7,y+13),'#704039','#452c35')
                d.line((cx-5,y+2,cx+5,y+2),'#e39a5d',2)
                d.ellipse((cx-2,y+6,cx+1,y+9),'#efbe6c')
    save(scene,'walls_'+room)

# Small pool of light, shadow and soft edges are shared between all rooms.
for name,power in [('falloff',2.1),('occlusion',.95)]:
    im=Image.new('RGBA',(192,192),'white')
    im.putalpha(Image.frombytes('L',im.size,bytes(round(255*max(0,1-hypot(x-95.5,y-95.5)/96)**power) for y in range(192) for x in range(192))))
    im.save(OUT/(name+'.png'),optimize=True)

# Dark sea outside the indoor cutaway, with a softly illuminated horizon.
bg=Image.new('RGB',(W,H))
d=ImageDraw.Draw(bg)
for y in range(H):
    color=mix(rgb('17243f'),rgb('365772'),min(1,y/388)) if y<388 else mix(rgb('254563'),rgb('111d35'),(y-388)/228)
    d.line((0,y,959,y),color)
for i in range(230):
    x,y=R.randrange(960),R.randrange(365)
    if i%16==0:
        d.line((x-2,y,x+2,y),'#7caab5');d.line((x,y-4,x,y+4),'#7caab5')
    d.rectangle((x,y,x+1,y+1),R.choice(['#88a6b6','#f4da9b','#57738e']))
for i in range(410):
    x,y=R.randrange(960),R.randrange(389,616);c=bg.getpixel((x,y))
    d.line((x,y,x+R.randrange(4,45),y),mix(c,rgb('83cbc6'),R.uniform(.04,.22)),R.choice([1,2]))
for x,y in [(92,83),(810,63),(878,117),(29,157)]:
    d.line([(x-6,y-2),(x-2,y-1),(x,y+2),(x+3,y-1),(x+7,y-3)],'#b2cbd0',2)
save(bg,'bay',128)
sea=Image.open(ROOT/'sources/t2i-567c73e5.png').convert('RGB')
save(crisp(sea.resize((960,616),Image.Resampling.LANCZOS)),'terrace',240)

# Floor is painted flat, then sampled once in the room's dimetric basis.
# The render grid has no connection to the navigation cells.
for kind in ['oak','tile','deck']:
    floor=Image.new('RGB',(864,864));d=ImageDraw.Draw(floor)
    if kind=='tile':
        for i in range(12):
            for j in range(12):
                x,y=i*72,j*72
                d.rectangle((x,y,x+71,y+71),'#ac8f75')
                d.rectangle((x+2,y+2,x+70,y+70),R.choice(['#eddcb5','#e9d4ad','#f3dbba']),'#fff0ca',2)
                for r,c in [(16,'#c6875c'),(11,'#426f72'),(5,'#e8b86d')]:d.polygon([(x+36-r,y+36),(x+36,y+36-r),(x+36+r,y+36),(x+36,y+36+r)],c)
                for a,b in ((4,4),(4,67),(67,4),(67,67)):
                    d.ellipse((x+a-8,y+b-8,x+a+8,y+b+8),'#65948b')
    else:
        deck=kind=='deck'
        for j in range(24):
            y=j*36
            x=-(j*82)%216-216
            while x<864:
                w=R.choice([188,224,246,272]);val=R.uniform(0,1)
                c=mix(rgb('b37357' if deck else 'd69768'),rgb('d9a880' if deck else 'ecc495'),val)
                d.rectangle((x,y,x+w,y+36),c,'#764845' if deck else '#aa7254',3 if deck else 2)
                d.line((x+2,y+3,x+w-3,y+3),mix(c,rgb('ffedbd'),.54),2)
                d.line((x+2,y+33,x+w-3,y+33),mix(c,rgb('a35243'),.36),2)
                for i in range(14):
                    a=R.randint(x+5,x+w-30);b=R.randint(y+6,y+30);u=min(x+w-4,a+R.randrange(20,124))
                    d.line([(a,b),((a+u)//2,b+R.choice([-2,0,1])),(u,b)],mix(c,R.choice([rgb('fff5cf'),rgb('8e5242')]),.19),R.choice([1,2]))
                if R.random()<.42:
                    a=R.randint(x+36,x+w-36);b=y+17
                    d.ellipse((a-20,b-5,a+20,b+5),outline=mix(c,rgb('8e5242'),.31),width=2)
                    d.ellipse((a-7,b-3,a+7,b+3),mix(c,rgb('8e5242'),.41))
                x+=w
    tile=floor.convert('RGBA').transform((864,324),Image.Transform.AFFINE,(1,8/3,-432,-1,8/3,432),resample=Image.Resampling.BICUBIC)
    platform=Image.new('RGBA',(880,352));d=ImageDraw.Draw(platform)
    for sign in (-1,1):
        x=440+432*sign
        d.polygon([(440,322),(x,160),(x,184),(440,346)],'#6c3941' if sign>0 else '#834336','#332638')
        for offset,c,w in [(0,'54313b',4),(3,'eaa963',3),(8,'b26743',6),(15,'4f303b',3),(18,'9c523d',2),(22,'35263b',3)]:
            d.line((440,324+offset,x,162+offset),'#'+c,w)
        for i in range(12):
            cx=440+sign*(i*36+13);cy=round(324-(i*36+13)*.375)+8
            d.rectangle((cx-1,cy-1,cx+1,cy+1),'#f5bd74')
    platform.alpha_composite(tile,(8,0));save(platform,kind,126)

# Luminous patches following the window mullions and a feathery penumbra.
for room,start,step,width in [('living',2.4,1.82,1.59),('bedroom',4.1,1.48,1.27),('kitchen',4.2,1.64,1.41)]:
    mask=Image.new('L',(864,324));d=ImageDraw.Draw(mask)
    def uv(a,b):return (432+(a-b)*36,(a+b)*13.5)
    for i in range(4 if room=='living' else 3):
        b=start+i*step
        for a,to in [(0,4.1),(4.27,8.3)]:
            d.polygon([uv(x,z+x*.14) for x,z in [(a,b),(to,b),(to,b+width),(a,b+width)]],175)
    mask=Image.blend(mask.filter(ImageFilter.GaussianBlur(2)),mask.filter(ImageFilter.GaussianBlur(12)),.55)
    light=Image.new('RGBA',mask.size,'#fff9bc');light.putalpha(mask.point(lambda x:x//2));light.save(OUT/('sun_'+room+'.png'),optimize=True)

def keyed(filename):
    im=Image.open(ROOT/'sources'/filename).convert('RGB')
    r,g,b=im.split();delta=ImageChops.subtract(ImageChops.darker(r,b),g)
    im.putalpha(delta.point(lambda v: 0 if v>63 else 255))
    return im

details=keyed('t2i-738a0b9d.png')
for i,(name,size) in enumerate([('compass',(458,172)),('whale',(408,153)),('kilim',(482,181)),
                                ('chair',(87,124)),('bench',(96,65)),('nightstand',(95,135)),
                                ('hydrangea',(92,103)),('fern',(104,157)),('trunks',(98,91))]):
    x=i%3*683;y=i//3*683
    crop=details.crop((x,y,x+682,y+682))
    crop=crop.crop(crop.getbbox())
    if name=='kilim':crop=crop.rotate(45,expand=True,resample=Image.Resampling.BICUBIC)
    save(crisp(crop.resize(size,Image.Resampling.LANCZOS)),name,128)

# High resolution rendition of the existing original resident. Custom atlases
# remain 64x80 per pose. The default uses twice as many texels on each axis.
source=keyed('t2i-33715d3b.png')
actor=Image.new('RGBA',(1536,160))
for i in range(12):
    x=i%4*256;y=i//4*341
    cell=source.crop((x,y,x+256,y+341));cell=cell.crop(cell.getbbox())
    if i==3:cell=ImageOps.mirror(cell)
    cell.thumbnail((118,132 if i in (5,8) else 148),Image.Resampling.LANCZOS)
    actor.alpha_composite(crisp(cell),(i*128+64-cell.width//2,156-cell.height))
save(actor,'resident',240)

# Only the near slats occlude the reader, leaving the hand and book visible.
back=Image.open(OUT/'chair.png').convert('RGBA')
matte=Image.new('L',back.size)
ImageDraw.Draw(matte).polygon([(0,0),(46,0),(46,36),(32,63),(0,75)],255)
back.putalpha(ImageChops.darker(back.getchannel('A'),matte))
back.save(OUT/'seat_back.png',optimize=True)
