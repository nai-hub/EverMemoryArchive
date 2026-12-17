"""Make replaceable study layers from the existing original resident and furniture."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageOps, ImageChops
import json,math

root=Path(__file__).resolve().parent/'game/art'
out=root/'study';out.mkdir(exist_ok=True)
manifest={}

def save(name,image,**meta):
    image.save(out/(name+'.png'),optimize=True)
    manifest[name]={'pivot':[0,0],'texelsPerUnit':2,**meta}

def split(src,pts,base,near):
    image=Image.open(root/src).convert('RGBA')
    mask=Image.new('L',image.size)
    ImageDraw.Draw(mask).polygon(pts,255)
    face=Image.new('RGBA',image.size);face.paste(image,mask=mask)
    image.paste((0,0,0,0),mask=mask)
    save(base,image);save(near,face)

split('scene/chair.png',[(0,0),(58,0),(57,68),(49,75),(8,71),(0,66)],'seat','back')
split('axon/desk.png',[(0,25),(173,90),(244,64),(244,166),(0,166)],'desktop','apron')
# Side-facing character layers, same leg and hip registration for every seated pose.
sheet=Image.open(root/'scene/resident.png').convert('RGBA')
def pose(n):return sheet.crop((128*n,0,128*(n+1),160))
stand=pose(2);sit=ImageOps.mirror(pose(5))
reader=Image.new('RGBA',(128*5,160))
for i in range(5):
    frame=Image.new('RGBA',(128,160))
    if i==0:frame=stand
    elif i==1:
        frame.alpha_composite(stand.crop((0,0,128,103)),(-4,2))
        frame.alpha_composite(stand.crop((0,103,128,160)),(0,103))
    elif i==2:
        frame.alpha_composite(sit.crop((0,107,128,160)),(0,107))
        frame.alpha_composite(stand.crop((0,0,128,110)),(-1,5))
    else:
        frame=sit.copy()
        if i==3:
            # Incline the head toward the pages. Keep feet, knees and torso fixed.
            head=frame.crop((0,0,128,95));frame.paste((0,0,0,0),(0,0,128,95))
            frame.alpha_composite(head.rotate(8,center=(65,90),resample=Image.Resampling.BICUBIC),(-2,2))
    reader.alpha_composite(frame,(128*i,0))
save('reader',reader,cell=[128,160],frames=['turn','reach','lower','read','pause'],pivot=[64,154],
     anchors={'seat':[67,134],'shoulder':[53,105],'hands':[[25,110],[65,115]],'book':[44,111]})
# A small bound volume, the page travelling around its spine in 9 steps.
book=Image.new('RGBA',(72*10,48))
ink='#502d37';honey='#d7a562';milk='#fff5d7'
for i in range(10):
    f=Image.new('RGBA',(72,48));d=ImageDraw.Draw(f)
    if i==9:
        d.polygon([(10,22),(50,14),(61,24),(60,34),(20,41),(10,32)],'#783947',ink,2)
        d.polygon([(12,25),(51,18),(59,25),(59,31),(20,38),(12,31)],'#edcf99',ink)
        d.polygon([(10,19),(50,12),(62,24),(19,32)],'#285a61',ink,2)
        d.line([(16,21),(48,15),(57,23),(22,29),(16,21)],honey,1)
        d.line((34,34,37,43),'#cc4831',3)
    else:
        d.polygon([(3,9),(34,16),(65,7),(69,35),(38,44),(9,37)],'#854149',ink,2)
        d.polygon([(6,8),(34,14),(64,6),(67,32),(38,40),(10,34)],'#dfbc84',ink,2)
        d.polygon([(6,6),(22,8),(34,14),(48,7),(63,4),(66,29),(51,31),(38,37),(24,31),(10,31)],milk,ink,2)
        d.line((34,14,38,37),'#a67257',2)
        for j in range(4):
            x=13+j;y=14+j*4
            d.line((x,y,x+14-(j%2)*4,y+2),'#bd956e',1)
            d.line((x+30,y-1,x+44-(j%3)*2,y-4),'#b27c5c',1)
        d.line((38,35,40,45),'#dc503d',2)
        if 0<i<8:
            a=math.pi*i/8;dx=round(27*math.cos(a));dy=round(14*math.sin(a))
            d.polygon([(34,14),(34+dx,12-dy),(38+dx,34-dy),(38,37)],'#fffbed' if i<5 else '#f0d099',honey,1)
            d.line((34+dx,12-dy,38+dx,34-dy),ink)
    book.alpha_composite(f,(72*i,0))
save('pages',book,cell=[72,48],frames=['open']+['turn_'+str(i) for i in range(1,8)]+['settled','closed'],pivot=[36,24])
(out/'index.json').write_text(json.dumps(manifest,indent=2)+'\n')
