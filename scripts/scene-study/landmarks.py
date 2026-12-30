"""Local coast fixture: draw at 1:2, keep a single pixel grid for the small props."""
from PIL import Image, ImageDraw
from characters import ROOT

OUT=ROOT/'examples/resident-lab/dist'
ink='#4a3642'; shade='#7e4239'; oak='#b7693c'; sun='#f1b65b'; cream='#ffedb6'; teal='#26656b'


def prop(name,w,h,paint):
    im=Image.new('RGBA',(w,h))
    d=ImageDraw.Draw(im)
    d.ellipse((1,h-7,w-2,h-1),(42,21,39,94))
    paint(d)
    im.resize((w*2,h*2),Image.Resampling.NEAREST).save(OUT/(name+'.png'))


def tower(d):
    d.line((24,1,24,14),ink,2)
    d.polygon([(25,2),(38,4),(32,7),(25,7)],'#e9513b',ink)
    d.polygon([(16,25),(33,25),(39,65),(9,65)],cream,ink)
    d.polygon([(27,26),(32,26),(38,64),(29,64)],'#c79574')
    for y in (32,49):
        x=15-(y-30)//6
        d.polygon([(x,y),(48-x,y),(49-x,y+8),(x-1,y+8)],'#d14d39',shade)
        d.line((x+2,y+1,25,y+1),'#fc8d52')
        d.rectangle((22,y-2,25,y+3),teal,ink)
    d.rectangle((14,14,34,24),sun,ink,2)
    for x in (16,23,30): d.rectangle((x,16,x+2,21),'#fff7a4')
    d.polygon([(10,15),(24,6),(38,15)],teal,ink)
    d.line((13,14,23,8),'#63afb2')
    for y in (22,26,62):d.rectangle((9,y,39,y+2),teal,ink)
    for x in range(10,40,5):d.line((x,22,x,27),ink)
    d.rounded_rectangle((20,53,27,64),3,teal,ink)
    d.point((25,59),sun)
    d.rectangle((6,65,42,67),'#a98b7e',ink)


def bed(d):
    for y in (3,14,25):
        d.rectangle((3,y,48,y+9),oak,ink)
        d.rectangle((4,y+1,47,y+6),shade)
        d.line((4,y+7,47,y+7),sun)
        for x in range(9,48,11):
            for off in (-3,2):
                d.ellipse((x+off-2,y,x+off+2,y+4),'#6a9d36','#314c33')
            d.ellipse((x-2,y-2,x+2,y+2),'#afd54a','#457037')
            d.rectangle((x-1,y+3,x+1,y+5),'#fc7753' if y==14 else '#ecbd44')


def bench(d):
    for x in (6,44):
        d.rectangle((x,4,x+4,49),oak,ink); d.line((x+1,4,x+1,46),sun)
    for y in (6,13,20):d.rectangle((3,y,52,y+6),oak,ink)
    d.rectangle((6,38,48,42),shade,ink)
    for x in (14,24,34):
        d.line((x,10,x,23),cream,2)
        d.rectangle((x-2,16,x+2,21),teal,ink)
    d.rectangle((10,10,19,13),'#a1b7aa',ink)
    d.line((32,9,36,11),sun,2)
    d.polygon([(6,27),(49,27),(55,36),(0,36)],sun,ink)
    d.rectangle((0,35,55,38),oak,ink)
    d.line((2,35,53,35),cream)
    for x in (11,18,25):d.pieslice((x,26,x+7,33),180,360,cream,shade)
    d.rectangle((38,20,45,31),teal,ink); d.line((40,21,40,28),'#5fcbba')


def rack(d):
    for x in (4,43):
        d.rectangle((x,5,x+3,36),oak,ink); d.line((x+1,6,x+1,34),sun)
        d.rectangle((x-2,34,x+5,37),'#bd9584',ink)
    d.rectangle((1,4,49,7),oak,ink)
    d.rectangle((3,2,47,4),sun,ink)
    for x in (17,32): d.ellipse((x-1,6,x+1,9),cream,ink)


if __name__=='__main__':
    OUT.mkdir(exist_ok=True,parents=True)
    prop('beacon-tower',49,71,tower)
    prop('herb-bed',52,38,bed)
    prop('workbench',56,53,bench)
    prop('chime-rack',51,41,rack)
