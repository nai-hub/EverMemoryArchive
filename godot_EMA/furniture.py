"""Turn two Penguin image sheets into native, independently replaceable PNGs.
Dimensions refer to the 480x270 viewport. Art looks toward the lower left by default.
"""
import json
from pathlib import Path
from PIL import Image, ImageChops, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent
OUT = ROOT/'game/art/axon'
OUT.mkdir(exist_ok=True)
index = {}


def sheet(filename):
    image = Image.open(ROOT/'sources'/filename).convert('RGB')
    r, g, b = image.split()
    # Key by excess magenta. This also clears gaps under tables and between ropes.
    excess = ImageChops.subtract(ImageChops.darker(r,b),g)
    image.putalpha(excess.point(lambda v: 0 if v>67 else 255))
    return image


def sprite(key, area, size, footprint=(0,0), lift=1, mirror=False, anchor_x=None, **meta):
    cell = source.crop(area)
    cell = cell.crop(cell.getbbox())
    if mirror:
        cell = ImageOps.mirror(cell)
    # Area resampling in premultiplied alpha, followed by a hard pixel edge.
    pivot = [(size[0]//2 if anchor_x is None else anchor_x)*2,(size[1]-lift)*2]
    size = (size[0]*2,size[1]*2)
    small = cell.resize(size,Image.Resampling.LANCZOS)
    mask = small.getchannel('A').point(lambda a: 255 if a>=112 else 0)
    rgb = small.convert('RGB').filter(ImageFilter.UnsharpMask(1,76,5))
    pixels = rgb.quantize(156, dither=Image.Dither.NONE).convert('RGBA')
    # Remove faint key spill on antialiased edge pixels.
    pixels.putdata([(r,min(255,max(g,min(r,b)-28)),b) if a else (0,0,0)
                    for (r,g,b,_),a in zip(pixels.getdata(),mask.getdata())])
    pixels.putalpha(mask)
    index[key] = dict(pivot=pivot,texelsPerUnit=2,footprint=footprint,**meta)
    pixels.save(OUT/(key+'.png'), optimize=True)
    if 'bulb' in meta:
        # Preserve the geometry of both states of the lamp.
        import math
        x,y=[v*2 for v in meta['bulb']]
        for v in range(size[1]):
            for u in range(size[0]):
                f=max(0,1-math.hypot(u-pivot[0]-x,v-pivot[1]-y)/(size[0]*.54))
                r,g,b,a=pixels.getpixel((u,v))
                if a and f: pixels.putpixel((u,v),(min(255,r+round(255*f)),min(255,g+round(210*f)),min(255,b+round(95*f)),a))
        pixels.save(OUT/(key+'_on.png'),optimize=True)
        index[key+'_on']=index[key]

# The generated art has roughly 1:2 slopes. Rescale both the object and its
# footprint to 3:8, using the centre of the feet rather than the bottom tip.
source=sheet('t2i-bd03e932.png')
sprite('desk', (0,0,680,670),(122,83),(86,36),20,True,surface=39)
sprite('sofa', (680,0,1360,670),(118,78),(78,40),19,seat=21)
sprite('piano',(1360,0,2048,670),(108,96),(75,33),17)
sprite('bed',(0,670,680,1270),(134,90),(51,83),24,surface=28)
sprite('table',(680,670,1360,1270),(106,66),(63,43),16,True,surface=31)
sprite('counter',(1360,670,2048,1270),(134,85),(99,35),24,True,surface=35)
sprite('shelf',(0,1270,680,2048),(78,104),(57,21),14,True)
sprite('chair',(680,1270,1360,2048),(66,70),(33,33),11,seat=19)
sprite('swing',(1360,1270,2048,2048),(112,101),(75,37),18,seat=25)

source=sheet('t2i-29b4eb14.png')
# The model spaced its rows irregularly. Cut through the actual empty gutters.
def slot(i):
    y=(0,632,1210,1792)
    return (i%4*600,y[i//4],i%4*600+600,y[i//4+1])

sprite('telescope',slot(0),(47,52),(23,23),6)
sprite('plant',slot(1),(38,40),(20,20),3)
sprite('tree',slot(2),(54,76),(24,24),4)
sprite('floor_lamp',slot(3),(31,79),(17,17),4,bulb=[0,-52])
sprite('desk_lamp',slot(4),(28,35),(14,14),3,anchor_x=10,bulb=[11,-21])
sprite('book',slot(5),(36,21),lift=8)
sprite('journal',slot(6),(25,18),lift=8)
sprite('whale',slot(7),(30,20),lift=3)
sprite('coffee',slot(8),(72,47),(46,34),8,surface=17)
sprite('tea',slot(9),(42,24),lift=5)
sprite('plate',slot(10),(31,16),lift=5)
sprite('chime',slot(11),(17,46))
(OUT/'index.json').write_text(json.dumps(index,indent=2)+'\n')
