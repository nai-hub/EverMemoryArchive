"""Original hand-pixel layers, 480 x 270 design grid. No network or model dependency."""
from pathlib import Path
from random import Random
from math import sin,cos,pi,exp
from PIL import Image,ImageDraw
OUT=Path(__file__).parent/'game/art/env'
OUT.mkdir(parents=True,exist_ok=True)
rng=Random(238)
R=rng.randint
ink='#533843'; dark='#84443b'; warm='#c57749'; honey='#edad67'; milk='#ffefcb'; leaf='#478368'; tide='#39768a'
def new(w=480,h=270):
 global pic,d
 pic=Image.new('RGBA',(w,h));d=ImageDraw.Draw(pic)
def save(n):pic.save(OUT/(n+'.png'),optimize=True)
def b(x,y,w,h,c):
 if w>0 and h>0:d.rectangle((x,y,x+w-1,y+h-1),c)
def l(x,y,u,v,c,w=1): d.line((x,y,u,v),c,w)
def oval(x,y,w,h,c):d.ellipse((x-w,y-h,x+w,y+h),fill=c)
def poly(points,c):d.polygon(points,fill=c)
def mix(a,z,t):return tuple(round(int(a[i:i+2],16)*(1-t)+int(z[i:i+2],16)*t) for i in (1,3,5))
def beams(x,y,w,h):
 for color,i in [(ink,0),(dark,1),(warm,2),(honey,3)]:b(x+i,y+i,w-2*i,h-2*i,color)
 if w>h:b(x+3,y+3,w-6,1,'#ffde97')
 else:b(x+3,y+3,1,h-6,'#ffde97')
def star(x,y,c):b(x-2,y,5,1,c);b(x,y-2,1,5,c)
def sky(mode,a,z,cloud,mountain,sea,shine):
 new(480,170);night=mode=='night';sun=mode=='day'
 for y in range(105): b(0,y,480,1,mix(a,z,y/105))
 for y in range(105,170):b(0,y,480,1,mix(sea,mountain,(y-105)/75))
 if night:
  for _ in range(132):
   x,y=R(0,478),R(0,83);b(x,y,1,1,milk)
   if R(1,8)==1:star(x,y,'#ffefa7')
 for x in [22,129,202,278,402]:
  y=R(40,68)
  for _ in range(21):
   u=R(-47,47);h=R(2,9)+(44-abs(u))//5
   oval(x+u,y-h//2,R(6,19),h//2,cloud)
  for i in range(5): b(x+R(-55,32),y+R(1,7),R(8,32),1,cloud)
 oval(257,47,16,16,'#fff5bc' if not night else '#fff7d5')
 if night:oval(251,43,13,13,a)
 for x in range(480):
  y=int(95+6*sin(x/23)+9*cos(x/42)+3*sin(x/9));b(x,y,1,106-y,mountain)
  if x<210 or x>326:
   h=R(3,14);b(x,105-h,1,h,mountain)
 for i in range(730):
  x,y=R(0,478),R(105,169);b(x,y,R(1,10),1,shine if abs(x-257)<R(3,27) else rng.choice([cloud,mountain,sea]))
 for x,y in [(174,116),(231,110),(406,118)]:
  poly([(x-6,y),(x+7,y),(x+3,y+3),(x-4,y+3)],ink);poly([(x-4,y-2),(x,y-10),(x,y-2)],milk);b(x,y-11,1,11,dark)
 # A cluster of terracotta-roofed cottages along the far quay.
 for x in list(range(0,82,18))+list(range(116,189,16))+list(range(334,470,16)):
  y=R(95,103);b(x,y,16,108-y,cloud);poly([(x-2,y),(x+7,y-9),(x+17,y)],dark if night else '#b66858');b(x+4,y+2,3,3,'#ffd47d' if not sun else tide)
 oval(292,107,21,3,mountain);poly([(285,106),(289,64),(296,64),(301,106)],cloud)
 poly([(295,65),(298,65),(301,106),(296,106)],'#966a73');b(288,78,11,6,'#d56149');b(286,95,14,6,'#d56149');b(285,65,15,3,ink);b(288,56,9,9,ink);b(289,57,7,7,shine);poly([(285,56),(292,48),(300,56)],'#ad4940');b(292,45,1,5,ink)
 if not sun:star(292,60,'#fffbed')
 save('sea_'+mode)
sky('day','#43aee4','#fff8ca','#fff5dd','#6ca5b2','#46b5c7','#ffffc8')
sky('dusk','#865c9c','#ffbf70','#ffbc8d','#975f75','#d47d7b','#fff0a7')
sky('night','#18214b','#6166aa','#394672','#253556','#255483','#90c6ed')
# Broad waxed floorboards with staggered joins, knots and hand-cut bevels.
new()
for j in range(11):
 y=133+j*13;x=-(j*67)%115-115
 while x<480:
  w=R(70,121);b(x,y,w,13,'#975240');b(x+1,y+1,w-1,11,rng.choice(['#d48a56','#d78f5e','#e09962','#e6a46b']));b(x+1,y+1,w-1,1,'#fac07c')
  for t in range(14):b(x+R(2,w-17),y+R(3,10),R(2,16),1,rng.choice(['#c57c4c','#efad6c']))
  b(x+3,y+4,1,1,dark);b(x+3,y+9,1,1,dark);x+=w
beams(0,262,480,9);save('oak')
new()
for x in range(0,480,16):
 b(x,0,16,143,'#ffe0aa');b(x,0,1,143,'#edbd8b');b(x+1,0,1,143,'#fff0c6');b(x,104,16,38,'#327070');b(x+1,104,14,38,'#6a9c84');b(x+2,106,1,36,'#afd2a6')
 for y in range((x//16%2)*14+17,101,28):
  poly([(x+8,y-4),(x+11,y),(x+8,y+4),(x+5,y)],'#f3bf8f');b(x+8,y,1,1,milk)
beams(0,99,480,8);beams(0,136,480,10)
b(138,11,204,111,(0,0,0,0));save('wall')
new()
for x in [0,464]:beams(x,-3,16,153)
beams(0,0,480,11)
for x in [15,449]:
 for i in range(18):b(x+(0 if x==15 else i),10+i,18-i,1,dark)
for x in [128,338]:beams(x,9,14,119)
for x in [198,278]:b(x,12,5,114,dark);b(x+1,12,2,114,honey)
beams(125,8,230,10);beams(118,118,244,11);b(136,39,206,5,dark);b(137,40,204,2,honey)
for x in (147,212,219,298):l(x,46,x-8,57,'#ffffff75',2)
save('frame')
new(57,123)
for y in range(112):
 w=int(12+28*abs(cos(y*pi/150)))
 for i in range(w):
  j=i/w;c=['#225264','#41777a','#5da599','#90c5a4','#4d8a87'][int(j*18+y/38)%5];b(5+i,y+5,1,1,c)
 b(4,y+5,1,1,ink);b(w+5,y+5,1,1,ink);b(w+3,y+5,2,1,'#fbe5a8')
for x in [5,16,28,39]:b(x,0,4,6,dark)
b(3,76,18,6,dark);b(4,77,16,3,honey);b(19,80,2,10,honey);oval(20,90,2,3,'#f7c957');save('curtain')
new(186,72)
for i,c in [(0,ink),(1,'#be6051'),(4,'#ffd485'),(6,'#a74e50'),(9,'#db8061'),(11,'#e98a63')]:d.rounded_rectangle((6+i,1+i,179-i,70-i),max(1,14-i),c)
for x in range(18,171,10):
 for y in (9,62):b(x,y,3,1,milk)
for side in (1,-1):
 for j in range(12):b(3 if side==1 else 180,14+j*4,4,2,'#ffeab8')
for x in (45,93,141):
 for r,c in [(18,'#bd6050'),(14,'#fbc487'),(10,'#56918a'),(6,'#be6755')]:poly([(x-r,36),(x,36-r//2),(x+r,36),(x,36+r//2)],c)
 star(x,36,milk)
save('rug')
new(79,97);beams(0,0,79,97);b(5,4,69,87,'#713f38')
for y in [27,48,69,89]:
 x=7
 while x<69:
  w=R(3,8);h=R(11,18);b(x,y-h,w,h,rng.choice(['#528681','#a25348','#edbd74','#d47d4e','#52627b','#f2d09e']));b(x+1,y-h+2,w-2,1,milk);b(x+1,y-3,w-1,1,honey);x+=w+1
 b(4,y,70,3,dark);b(4,y,70,1,honey)
save('shelf')
new(55,46);beams(0,0,55,46);b(4,4,47,38,milk);b(7,7,41,32,'#79c5c7');oval(35,15,5,5,'#ffe175');b(7,26,41,13,tide);poly([(15,25),(25,10),(25,25)],milk);poly([(27,25),(27,15),(35,25)],'#ef9166');l(13,27,36,27,dark,3);save('print')
new(128,52);b(0,40,128,7,dark);b(0,40,128,2,honey)
for i in range(7):
 x=i*17+9;y=R(17,24);b(x,y,12,40-y,rng.choice(['#569c98','#dc9560','#f9d79d']));b(x+1,y,2,40-y,milk);b(x-1,y-3,14,4,dark);b(x+2,y+5,8,6,milk)
save('pantry')
new(48,70);oval(24,23,20,20,ink);oval(24,23,18,18,honey);oval(24,23,15,15,milk)
for i in range(12):b(24+int(12*cos(i*pi/6)),23+int(12*sin(i*pi/6)),2,2,dark)
l(24,23,17,17,ink,2);l(24,23,31,21,ink,2);b(23,43,2,16,dark);oval(24,58,5,5,honey);save('clock')
new(68,94)
for i in range(40):
 x=R(5,60);y=R(5,64);l(34,75,x,y,leaf);oval(x,y,5,4,'#2a6860');oval(x+1,y-2,4,3,rng.choice(['#88b960','#70a86d','#bfd471']))
poly([(15,68),(52,68),(46,93),(21,93)],dark);b(14,67,40,7,warm);b(15,67,38,2,honey);b(23,75,20,15,'#d4774c');b(24,76,5,13,'#ffa776');save('tree')
new(104,43)
for i in range(76):
 x=R(4,99);y=R(4,26);oval(x,y+3,4,4,leaf)
 if i%3==0:oval(x,y,3,3,rng.choice(['#ffe1ae','#fffbe3','#e26656','#f0a856']));b(x-1,y-1,2,2,'#f3c557')
beams(2,25,100,18);save('flowers')
new()
for x in range(0,480,18):b(x,106,5,37,dark);b(x,106,2,33,honey)
beams(0,101,480,10);beams(0,135,480,10);beams(0,0,480,11)
for x in [14,453]:beams(x,2,12,149)
for x in range(0,480,4):
 y=R(2,14)+int(10*cos(x/21));oval(x,y,6,7,leaf);oval(x,y-5,4,6,rng.choice(['#accf6c','#7eb568']))
for x in range(15,460):
 y=int(19+12*abs(sin((x-15)*pi/110)));b(x,y,1,1,ink)
 if x%22==0:b(x,y,2,5,ink);oval(x+1,y+6,2,3,'#fff8a8')
save('pergola')
new(104,149)
for x in [9,93]:b(x,0,3,135,dark);b(x+1,0,1,135,honey)
beams(2,124,101,15);b(4,120,97,8,'#31747b');b(6,120,93,6,'#ffcd6a');save('swing')
new(170,170)
for x in range(170):
 for y in range(170):
  r=((x-85)**2+(y-85)**2)/7225
  if r<1:pic.putpixel((x,y),(255,208,112,int(182*(1-r)**3)))
save('glow')
new(64,16);oval(32,8,31,7,(75,37,50,88));save('shadow')
# Little original animal visitor, eight evenly spaced 44x58 frames.
new(44*8,58)
for i in range(8):
 x=22+44*i; y=26+(1 if i in [2,4,5] else 0); sitting=i in (5,6,7)
 if sitting:y+=6
 for a in [-1,1]:
  fy=(52 if sitting else 53)+(2*a if i==2 else -2*a if i==3 else 0)
  oval(x+6*a,fy,5,2,ink);b(x+6*a-3,fy-2,7,3,'#934e3b')
 oval(x-11,44,7,5,ink);oval(x-11,43,6,4,warm)
 oval(x,y+14,12,12,ink);oval(x,y+14,11,11,'#296177');oval(x,y+12,10,8,'#579a9a')
 b(x-1,y+12,3,10,honey);b(x-10,y+9,21,3,'#aa4548');b(x-7,y+9,16,2,'#ff9261')
 for a in (-1,1):
  oval(x+a*12,y-9,5,5,ink);oval(x+a*12,y-9,4,4,warm);oval(x+a*12,y-9,2,2,dark)
 oval(x,y-2,16,13,ink);oval(x,y-2,15,12,'#be713e');oval(x,y-4,14,10,'#e09a55')
 oval(x,y,13,8,'#ffdd9c');oval(x,y+3,9,5,'#fff3cf');oval(x,y,2,1,ink)
 for a in (-1,1):
  e=x+7*a
  if i in [1,7]:b(e-2,y-3,5,1,ink)
  else:oval(e,y-3,1,2,ink);b(e,y-4,1,1,milk)
  b(e-3+3*a,y+1,5,2,'#ec8a66')
  l(x,y+2,x+2*a,y+3,ink)
  py=y+15+((i%2)*2-1)*a if i in [2,3] else y+15
  oval(x+11*a,py,3,4,ink);oval(x+11*a,py,2,3,'#ffcc83')
 # sea-green knitted beret with a tiny star pin
 oval(x-2,y-15,14,6,ink);oval(x-2,y-15,13,5,'#347681');oval(x-3,y-17,11,3,'#6db6aa');b(x-14,y-13,27,3,ink);b(x-13,y-13,25,2,tide);star(x+7,y-15,'#ffdf81')
 if i==6:
  for a in [-1,1]:
   poly([(x,y+14),(x+10*a,y+11),(x+10*a,y+19),(x,y+22)],dark);l(x,y+13,x+10*a,y+10,milk,2)
 if i==7: b(x-7,y+13,14,6,milk);b(x-6,y+13,12,2,warm)
save('guest')
