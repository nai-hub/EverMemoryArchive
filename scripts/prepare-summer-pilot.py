"""Local R18-18 art study: original JPGs -> keyed, relit, hand-detailed south pilot.
Run with Pillow. No model, pack, installation or editing the input artwork.
"""
from hashlib import sha256
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageChops

HD = Path(__file__).resolve().parents[1] / 'tmp/pixel_chars/chestnut_girl/hd'
OUT = HD / 'summer-pilot'
ORIGINALS = {
    'ref1': '88d347847edf6c6a281b3f601b3bab207d27066ad4cf14f6e6902b12f916e577',
    'S_h0': '90012ea06c4ac5156c267802394652ac582996a92733c308b4933e6c6b86a208',
    'S_h1': '15554b1c3b9c03ed93107cb1d8a74ca7e000eca83014d2066c6d0c36b3655050',
}


def read(name):
    path = HD / 'raw' / (name + '.jpg')
    if sha256(path.read_bytes()).hexdigest() != ORIGINALS[name]:
        raise ValueError(f'Unexpected original: {name}')
    return Image.open(path).convert('RGB')


def key(im):
    # Only this warm palette on a magenta matte. Remove JPEG fringe before resampling.
    r, g, b = im.split()
    excess = ImageChops.subtract(b, g)
    mask = excess.point(lambda p: 255 if p < 39 else 0).filter(ImageFilter.MinFilter(3))
    rgb = Image.merge('RGB', (r, g, ImageChops.darker(b, g.point(lambda p: p+15))))
    rgb.putalpha(mask)
    return rgb


def finish(sprite, top, portrait):
    # A sea-glass clasp, a five-petal hair comb and gold filament. Coordinates are
    # registered to the crown, not the bottom of the image or the cape's extent.
    src = sprite.copy()
    pix = sprite.load()
    for y in range(256):
        for x in range(256):
            r, g, b, a = src.getpixel((x, y))
            if a < 128:
                pix[x, y] = (0, 0, 0, 0)
                continue
            sun = (x-128)/50 + (90-y)/280
            # Cool bounced light in the shade, warm glints on the sun-facing edge.
            edge = src.getpixel((x+1, y-1))[3] < 128
            h = y-top
            if 66 <= h <= 87 and r-g > 67 and b > g-15 and g < 114:
                r, g, b = 17+g//3, int(r*.72), int(r*.7+21)
            r, g, b = r+sun*12, g+sun*7, b-sun*9+6
            if edge and (x > 123 or h < 33):
                r, g, b = (r*0.48+134, g*0.48+102, b*0.48+49)
            pix[x, y] = tuple(max(0, min(255, round(v))) for v in (r, g, b))+(255,)
    draw = ImageDraw.Draw(sprite)
    def path(points, color, w=1):
        draw.line([(128+x, top+y) for x,y in points], color, width=w)
    def spot(x, y, color, size=1):
        x, y = x+128, y+top
        draw.rectangle((x, y, x+size-1, y+size-1), color)
    x, y = (21, 36) if portrait else (18, 29)
    path([(x-5,y+2),(x+6,y+8),(x+9,y+13)], '#69333a', 3)
    path([(x-5,y+1),(x+6,y+7),(x+9,y+12)], '#ffda70')
    flower = ['....dd....','...dWWd...','dd.dWod.dd','dWdoYoodWd','dWoYyYoowd','.dooYoodd.','..do.doWd.','.dWoddoWd.','.dwwd.dd..','..dd......']
    palette = dict(d='#72353d',W='#fffde4',w='#ffd4a0',o='#ffb34e',Y='#ffd330',y='#c67226')
    for j,row in enumerate(flower):
        for i,c in enumerate(row):
            if c in palette:
                spot(x+i-4, y+j-4, palette[c])
    spot(x+8, y+12, '#96f6f0', 2)
    # Fine locks follow the hair mass; keep the highlights off the cheeks.
    for dx,dy in [(-2,0),(1,2),(5,4)]:
        path([(-18+dx,31+dy),(-15+dx,26+dy),(-10+dx,22+dy)], '#e6975c')
    if not portrait:
        for eye in [-8,7]:
            spot(eye,46,'#fffbda',2)
            spot(eye+2,49,'#f8ae53')
        path([(-18,72),(-11,76),(-4,77),(3,77),(16,73)], '#fbc665')
    bx,by=(5,77) if portrait else (0,78)
    for radius,color in [(6,'#512c3b'),(5,'#ec9940'),(4,'#ffe295'),(3,'#125366'),(2,'#1fa6ac')]:
        u, v = 128+bx,top+by
        draw.polygon([(u,v-radius),(u+radius,v),(u,v+radius),(u-radius,v)],fill=color)
    spot(bx,by-2,'#eeffff',2)
    return sprite


def frame(im, center, crown, bottom, portrait=False):
    # Keep the same scale for all eight poses. Plant the active boot, not the
    # trailing one. Source heel-to-crown differences give the bob without jitter.
    scale = 224/(750 if portrait else 944)
    tile = key(im.crop((center-300,crown-12,center+300,bottom+12)))
    bounds = tile.getbbox()
    tile = tile.crop(bounds)
    width,height = round(tile.width*scale),round(tile.height*scale)
    tile = tile.resize((width,height),Image.Resampling.LANCZOS)
    target = Image.new('RGBA',(256,256))
    top = 240-height
    target.paste(tile,(128-round((300-bounds[0])*scale),top))
    return finish(target,top,portrait)


def main():
    ref, a, b = (read(name) for name in ORIGINALS)
    poses = [(350,468,1412),(1019,479,1402),(1699,468,1380),(2369,458,1391)]
    south = [frame(im,*pose) for im in (a,b) for pose in poses]
    portrait = frame(ref,518,177,927,True)
    OUT.mkdir(exist_ok=True)
    for size in (128,192,256):
        atlas = Image.new('RGBA',(4*size,2*size))
        for i,tile in enumerate(south):
            scaled = tile.resize((size,size),Image.Resampling.LANCZOS)
            atlas.paste(scaled,(i%4*size,i//4*size))
        atlas.save(OUT / f'south-{size}.png')
    portrait.save(OUT / 'design.png')
    print('Local pilot, design + 8 south poses:',[im.getbbox() for im in [portrait,*south]])


if __name__ == '__main__':
    main()
