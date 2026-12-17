"""Create preview boards. Pass the screenshot folder printed by tests/studio.mjs."""
from pathlib import Path
import json, shutil, sys
from PIL import Image, ImageDraw, ImageFont

ROOT=Path(__file__).resolve().parents[1]
DOCS=ROOT/'docs'
shots=Path(sys.argv[1])
font='/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
ink,sea,brick,paper='#193e3e','#407771','#ad4b30','#fbf4e4'

def board(w,h,heading,meta):
    global im,draw
    im=Image.new('RGB',(w,h),paper)
    draw=ImageDraw.Draw(im)
    draw.rectangle((0,0,w,8),fill=sea)
    label(36,56,heading,34,ink)
    label(w-34,56,meta,21,sea,'rm')
    draw.line((32,100,w-32,100),'#dac6a6',2)

def label(x,y,text,size,c=ink,anchor='lm'):
    draw.text((x,y),text,font=ImageFont.truetype(font,size,index=2),fill=c,anchor=anchor)

board(1992,1500,'海玻璃小屋  /  四个房间','GODOT EMA    •    12 × 12    /    0.375')
for i,(key,name) in enumerate(zip(('living','bedroom','kitchen','garden'),('客厅','卧室书房','厨房与餐台','花园阳台'))):
    x=24+(i%2)*984;y=166+(i//2)*692
    label(x+9,y-33,'0'+str(i+1),20,brick);label(x+54,y-33,name,24)
    screen=Image.open(shots/(key+'.png')).convert('RGB')
    im.paste(screen.resize((960,616),Image.Resampling.NEAREST),(x,y))
im.save(DOCS/'rooms.png',optimize=True)
for src,dest in [('overview','overview'),('studio','studio'),('custom','custom'),('bedroom','room')]:
    shutil.copyfile(shots/(src+'.png'),DOCS/(dest+'.png'))

board(1540,1506,'海玻璃小屋  /  斜俯家具','PENGUIN    ×    GODOT EMA     /     21 件独立素材')
assets=json.loads((ROOT/'assets.json').read_text())['assets']
for group,keys,w,h,y0 in [
    (3,'desk bed sofa piano table counter shelf chair swing',492,300,126),
    (6,'floor_lamp desk_lamp plant tree telescope coffee chime book journal whale tea plate',246,223,1035)]:
    for i,key in enumerate(keys.split()):
        meta=assets['axon_'+key]
        x,y=32+(i%group)*w,y0+(i//group)*h
        draw.rounded_rectangle((x+4,y+4,x+w-5,y+h-5),radius=12,fill='#f4e8d2',outline='#dfceb1',width=1)
        obj=Image.open(ROOT/'game'/meta['path']);scale=min((w-22)//obj.width,(h-58)//obj.height)
        obj=obj.resize((obj.width*scale,obj.height*scale),Image.Resampling.NEAREST)
        im.paste(obj,(x+(w-obj.width)//2,y+(h-36-obj.height)//2),obj)
        label(x+w//2,y+h-30,meta['name'].split(' · ')[-1],20,ink,'mm')
im.save(DOCS/'furniture.png',optimize=True)

