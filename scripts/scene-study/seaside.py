"""Offline Penguin NB3 sheets → registered, palette-matched sprites. No network."""
import json
from pathlib import Path
from math import isqrt
from PIL import Image, ImageFilter, ImageOps
import numpy as np

ROOT=Path(__file__).resolve().parents[2]
RAW=ROOT/'tmp/pixel_chars/seaside-unified'
LAB=ROOT/'examples/resident-lab'
ART=LAB/'art'
R=Image.Resampling
SHEETS={
    'master':('d63369a0','tower cottage stall workbench bedplot rack bench bulletin windchime'),
    'nature':('79881ffd','elm linden baytree rose leaf snow pink windowbox stone starfish box gate boat dock fence house'),
    'indoor':('9c0ab55b','bed lamp desk shelf stove cabinet window board chair'),
    'items':('7ef7b385','jug bluecup whitecup kettle book carafe bread rice apples bucket mint seashell journal beacon porch openbook'),
    'rooms':('ba8e0afc','study bedroom kitchen terrace'),
    'extra':('58a9ae11','cookbook dried-fish seaweed pan pot chest hook white-shell tidepool'),
    'ground':('0e21f914','grass paving sand sea')
}


def cut(sheet,n,source):
    size=sheet.width//n
    # On the master sheet the first roof row is taller than 1/3 of the image.
    rows=[0,780,1382,2048] if source=='master' else [round(sheet.height*i/n) for i in range(n+1)]
    for j in range(n):
        for i in range(n):
            img=sheet.crop((i*size,rows[j],(i+1)*size,rows[j+1]))
            if source=='ground':
                yield img.crop((32,32,size-32,size-32)).resize((320,320),R.LANCZOS)
                continue
            a=np.array(img,dtype='i')
            r,g,b=a.transpose(2,0,1)
            # JPEG fringe is saturated magenta too; de-spill before filtering.
            key=np.minimum(r,b)-g
            solid=Image.fromarray(np.uint8(key<50)*255).filter(ImageFilter.MedianFilter(3))
            a[:,:,2]=np.where(key>14,np.minimum(b,g+12),b)
            a[:,:,0]=np.where(key>22,np.minimum(r,g+26),r)
            img=Image.fromarray(a.astype('uint8'));img.putalpha(solid)
            bounds=solid.getbbox()
            if not bounds or min(bounds[2]-bounds[0],bounds[3]-bounds[1])<size//6:raise ValueError(source+' cut')
            yield img.crop(bounds)


def extract():
    parts={}
    for source,(run,keys) in SHEETS.items():
        sheet=Image.open(RAW/source/('t2i-'+run+'.jpg')).convert('RGB')
        names=keys.split();n=isqrt(len(names))
        for name,img in zip(names,cut(sheet,n,source),strict=True):
            limit={'house':360,'cottage':232,'stall':288,'dock':310,'tower':205,'terrace':320}.get(name,
                320 if source in ('rooms','ground') else 180 if source=='nature' else 144)
            img.thumbnail((limit,limit),R.LANCZOS)
            parts[name]=img
    # Sample equal-area swatches, not an area-weighted average dominated by water.
    swatches=Image.new('RGB',(64*8,64*((len(parts)+7)//8)),'#483243')
    for i,img in enumerate(parts.values()):
        a=img.convert('RGBA').resize((64,64),R.BOX)
        swatches.paste(a,(64*(i%8),64*(i//8)),a)
    palette=swatches.quantize(colors=192,dither=Image.Dither.NONE)
    ART.mkdir(exist_ok=True)
    for name,img in parts.items():
        layer=img.convert('RGB').quantize(palette=palette,dither=Image.Dither.NONE).convert('RGB')
        if img.mode=='RGBA':layer.putalpha(img.getchannel('A').point(lambda v:255 if v>=121 else 0))
        layer.save(ART/(name+'.png'),optimize=True)
        print(name,layer.size)


def artbook():
    art={name:Image.open(ART/(name+'.png')).convert('RGBA') for _,keys in SHEETS.values() for name in keys.split()}
    art.update(beach=art['sand'],square=art['paving'])
    data=json.loads((LAB/'seaside-art.json').read_text())
    for key in ('assets','labAssets','craft','templateFallbacks'):
        for name in data[key].values():
            if name not in art:raise ValueError(f'{key}: missing {name}')
    return art,data


if __name__=='__main__':
    import sys
    if '--extract' in sys.argv:extract()
    art,data=artbook()
    if '--board' in sys.argv:
        from seaside_board import board
        (LAB/'dist').mkdir(exist_ok=True)
        board(art,data,LAB/'dist')
