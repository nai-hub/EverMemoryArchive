"""Build the strictly local R18-18 trial. No network, models or installer."""
import io
import json
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter
from characters import ROOT, RAW, PEOPLE, sheets
from garden import garden
from porch import actions, furnishings
from terrain import W,H,OX,OY

OUT=ROOT/'examples/scene-lab/dist'
EXPORT=ROOT/'tmp/pixel_chars/ema-trio/pixi'


def contact():
    im=Image.new('RGBA',(144,54))
    for x,y,w,h,opacity in [(54,27,53,14,61),(69,27,57,17,51),(73,27,49,14,72),(75,28,35,10,86)]:
        spot=Image.new('RGBA',im.size)
        ImageDraw.Draw(spot).ellipse((x-w,y-h,x+w,y+h),(51,28,48,opacity))
        im.alpha_composite(spot)
    return im.filter(ImageFilter.GaussianBlur(2.3))


def encode(name,im):
    assert im.mode in ('RGB','RGBA') and max(im.size)<=1024
    buf=io.BytesIO()
    im.save(buf,'PNG',compress_level=7)
    png=buf.getvalue()
    if len(png)>2*1024*1024:raise ValueError('Image too large '+name)
    (EXPORT/(name+'.png')).write_bytes(png)
    return {'width':im.width,'height':im.height,'src':'data:image/png;base64,'+b64encode(png).decode('ascii')}


def bundle(name,data):
    js='window.emaStudyFiles['+json.dumps(name)+']='+json.dumps(data,separators=(',',':'))+';\n'
    dest=OUT/('study-'+name+'.js')
    temp=dest.with_suffix('.part')
    temp.write_text(js)
    temp.replace(dest)
    return len(js)


def main():
    required=[RAW/'ground.jpg',ROOT/'tmp/pixel_chars/chestnut_girl/hd/raw/ref1.jpg']
    for f,digest in zip(required,['b02657d386df123e','88d347847edf6c6a']):
        if not sha256(f.read_bytes()).hexdigest().startswith(digest):
            raise ValueError('Check the original for '+f.name)
    OUT.mkdir(exist_ok=True,parents=True)
    EXPORT.mkdir(exist_ok=True,parents=True)
    images,layers=garden()
    images['contact']=contact()
    room,inside=furnishings()
    room.update(actions())
    private={k:encode(k,v) for k,v in room.items()}
    ground={k:encode(k,v) for k,v in images.items()}
    sizes={n:{} for n in (128,192,256)}
    for person in PEOPLE:
        for name,im in sheets(person):
            size=int(name.split('-')[1])
            sizes[size][name]=encode(name,im)
    for size,data in sizes.items():
        files=[*ground.values(),*private.values(),*data.values()]
        pixels=sum(f['width']*f['height'] for f in files)
        if len(files)>128 or pixels>8_388_608:raise ValueError('Texture budget exceeded')
        print(size, len(files),'textures',pixels,'pixels',bundle(str(size),data),'bytes (characters)')
    print('cutaway',len(inside),'layers',bundle('room',{'images':private,'layers':inside}),'bytes')
    assets={'images':ground,'layers':layers,'bounds':dict(width=W,height=H,left=-OX,top=-OY)}
    print('environment',len(layers),'layers',bundle('garden',assets),'bytes')


if __name__=='__main__':main()
