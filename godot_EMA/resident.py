"""Chengxia, a coastal botanical illustrator. Original 64x80 sprite atlas."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parent
sheet = Image.new('RGBA',(64*12,80))
ink='#282339'; shadow='#51354c'; hair='#233354'; teal='#27516c'; mid='#37788a'; sheen='#76bab6'
skin='#ffdcaa'; rose='#ea906d'; pale='#fff5ce'; sand='#dfaf74'; copper='#b54738'; red='#eb6844'; gold='#ffbc44'
blue='#386480'; blue2='#22405d'; moss='#267679'; mint='#67c0ab'; leather='#833e30'

def frame(n):
    pic=Image.new('RGBA',(64,80))
    pen=ImageDraw.Draw(pic)
    def poly(points,color,line=None):pen.polygon(points,fill=color,outline=line)
    def oval(x,y,rx,ry,color,line=None):pen.ellipse((x-rx,y-ry,x+rx,y+ry),color,line)
    def rect(x,y,w,h,c):pen.rectangle((x,y,x+w-1,y+h-1),c)
    def line(points,c,width=1):pen.line(points,c,width)
    def star(x,y):
        line([(x-2,y),(x+2,y)],gold);line([(x,y-2),(x,y+2)],gold);rect(x,y,1,1,pale)
    seated=n in (5,8)
    walk=1 if n==2 else -1 if n==3 else 0
    # Foot contacts are fixed even when the torso breathes or the knees bend.
    for side in (-1,1):
        x=32+side*(7 if seated else 5)+walk*3
        y=74-(2 if walk==side else 0)
        rect(x-3,57,7,y-56,ink);rect(x-2,57,5,y-57,'#f2ad83')
        rect(x-2,64,5,7,pale);rect(x-1,66,4,1,'#6c9aa5')
        oval(x+side,y,5,3,leather,ink);rect(x-3,y-3,7,3,ink);rect(x-2,y-3,5,3,'#ba5d38')
        rect(x-2,y-2,4,1,gold);rect(x-3,y+1,7,1,'#d78048')
    # Build upper body in its own layer. A high sea-green knot and persimmon bow.
    base=pic;pic=Image.new('RGBA',(64,80));pen=ImageDraw.Draw(pic)
    oval(25,10,11,9,hair,ink);oval(24,9,9,7,teal);oval(25,10,7,5,hair)
    line([(17,9),(18,6),(23,4),(28,5)],mid,2);line([(21,6),(23,5),(25,5)],sheen)
    poly([(29,11),(38,3),(41,9),(39,14),(47,18),(34,17)],red,ink);rect(34,10,4,3,gold)
    poly([(13,22),(14,39),(9,47),(16,45),(15,49),(25,45),(39,46),(50,50),(48,46),(54,46),(50,36),(50,22)],hair,ink)
    # Dress and pleated hem, embroidered apron, brass fastenings.
    poly([(23,41),(40,41),(42,52),(48,62),(38,65),(24,65),(16,62),(21,53)],blue2,ink)
    poly([(24,47),(39,47),(43,60),(39,62),(23,62),(20,60)],moss)
    for x in (24,28,34,38):line([(x,51),(x+(x-30)//3,62)],blue2,2)
    line([(18,61),(24,63),(39,63),(45,61)],gold)
    poly([(26,48),(38,48),(39,55),(41,59),(37,61),(26,61),(23,59),(25,54)],'#e2b87b',shadow)
    poly([(26,49),(36,49),(39,58),(36,60),(27,60),(25,58)],pale)
    line([(28,55),(35,55),(34,58),(29,58),(28,55)],'#af8d6b');rect(32,55,1,2,red)
    for side in (-1,1):
        x=32+side*12;dy=walk*side*2
        oval(x,49+dy,5,7,copper,ink);oval(x,48+dy,4,5,red);rect(x-2,47+dy,4,1,'#ffae68')
        oval(x,55+dy,3,3,skin,ink);rect(x-3,52+dy,7,2,pale)
    poly([(20,41),(42,41),(47,49),(39,50),(32,47),(23,51),(16,49)],copper,ink)
    line([(18,48),(24,49),(31,46),(39,48),(45,47)],'#ff9860',2)
    poly([(25,41),(31,48),(38,41)],pale,leather);oval(31,47,2,2,gold,ink);rect(31,46,1,1,pale)
    line([(39,46),(23,56)],leather,2);oval(21,58,5,4,leather,ink);rect(17,56,9,3,'#d37d43');rect(21,58,2,2,gold)
    # Head and silhouette; two long side locks frame the cheeks.
    oval(32,27,19,18,hair,ink);oval(32,26,18,16,teal);oval(32,29,16,15,shadow)
    oval(32,30,15,13,'#f4ad85');oval(32,32,14,11,skin);rect(26,42,12,2,skin);rect(28,44,8,1,rose)
    for x in (17,47):oval(x,34,2,3,rose,shadow);oval(x,34,1,2,skin)
    for i,x in enumerate([25,39]):
        line([(x-3,28),(x,27),(x+2,28)],'#aa574e')
        if n in [1,8,10]:
            line([(x-3,33),(x-2,34),(x+1,34),(x+3,33)],ink,2)
        else:
            down=1 if n in (6,9) else 0
            rect(x-3,31+down,7,5,'#fffae5');rect(x-2,30+down,5,7,ink)
            rect(x-1,32+down,4,4,'#a84929');rect(x-1,35+down,4,1,'#f09734');rect(x,36+down,2,1,gold)
            rect(x-3,30+down,7,2,ink);rect(x-4 if not i else x+3,30+down,2,1,ink)
            rect(x-1,31+down,2,2,'white');rect(x+2,34+down,1,1,pale)
        oval(x-2 if i==0 else x+2,38,3,1,'#f5a081');rect(x-2 if not i else x+1,38,1,1,'#ffceab')
    if n==10:oval(32,39,2,2,'#be5449',shadow);rect(31,40,3,1,'#ff9384')
    else:line([(30,39),(31,40),(33,40),(34,39)],'#a05847')
    poly([(14,32),(15,21),(20,14),(26,12),(37,12),(45,16),(50,24),(49,36),(46,39),(44,27),(40,23),(42,28),(36,26),(33,21),(31,26),(26,29),(28,23),(23,27),(20,27),(19,39),(15,42)],hair)
    poly([(16,26),(18,19),(24,14),(32,13),(29,19),(21,25),(19,24),(17,34)],teal)
    poly([(31,13),(39,14),(45,18),(48,24),(42,19),(43,23),(36,18)],teal)
    line([(17,23),(20,20),(25,18),(22,22),(26,21),(31,17)],mid,2)
    line([(33,16),(39,20),(41,19),(46,24)],mid,2)
    for x,y in [(20,20),(24,19),(27,20),(36,18),(42,20)]:rect(x,y,2,1,sheen)
    for x in (16,47):line([(x,26),(x+1,32),(x,38)],mid);rect(x,35,1,3,sheen)
    # Hair accessory: two little orange blossoms with a leaf and pendant.
    poly([(42,24),(42,18),(46,21),(46,25)],mint,ink)
    for x,y in [(45,25),(49,28)]:
        oval(x,y,3,3,copper,ink);rect(x-2,y-1,5,3,red);rect(x-1,y-2,3,5,'#ffa14c');rect(x,y,1,1,pale)
    line([(49,31),(49,35)],gold);star(49,36);star(19,25)
    if n in [6,9]:
        poly([(21,48),(31,50),(43,47),(42,58),(32,61),(22,58)],leather,ink)
        poly([(22,48),(31,50),(41,48),(41,56),(31,59),(23,56)],pale)
        line([(31,50),(31,59)],'#b28564');line([(25,51),(29,52)],sand);line([(34,54),(39,52)],sand)
        if n==9:poly([(31,57),(33,46),(39,44),(39,53)],'#fffce1',sand)
        for x in (22,42):oval(x,54,2,2,skin,shadow)
    if n==7:
        oval(36,50,4,3,pale,ink);rect(26,47,10,8,ink);rect(27,48,8,6,'#98dcc7');rect(27,48,8,1,leather);rect(30,50,2,2,pale)
        for x in (25,37):oval(x,54,2,2,skin,shadow)
    if n==11:
        for x in (23,41):oval(x,49,3,2,skin,ink)
    base.alpha_composite(pic,(0,6 if seated else -1 if walk else 1 if n==4 else 0))
    return base

for n in range(12):sheet.alpha_composite(frame(n),(n*64,0))
sheet.save(root/'game/art/env/guest.png', optimize=True)
board=Image.new('RGB',(6*76,2*90),'#fff0ce')
for i in range(12):
    f=frame(i);board.paste(f,(i%6*76+6,i//6*90+4),f)
board.resize((1368,540),Image.Resampling.NEAREST).save(root/'docs/resident.png')
