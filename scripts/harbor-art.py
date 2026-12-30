"""Offline harbor plates and sprite atlases, in 1360 × 765 stage coordinates.

Only reads workspace artwork. The packaged WebPs are the runtime inputs. Rebuild
with Pillow + numpy. --cast additionally needs the local character studio output.
"""
from pathlib import Path
from math import sin, cos, pi
import random
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps, ImageEnhance, ImageChops

ROOT = Path(__file__).resolve().parent.parent
CONCEPTS = ROOT / 'EMA-concepts'
LAB = ROOT / 'examples/resident-lab'
OUT = ROOT / 'plugin/workbenches/ema-friends/ui'
R = Image.Resampling
UNIT = 2
rng = random.Random(7210)


def plate(key):
    return Image.open(CONCEPTS / (key + '.jpg')).convert('RGB')


def save(a, name, art=False):
    if not art:
        a = a.resize((1920, 1080), R.LANCZOS)
        a = a.filter(ImageFilter.UnsharpMask(radius=1, percent=60, threshold=3))
        a = ImageEnhance.Color(a).enhance(1.09)
    path = OUT / ('town-' + name + '.webp')
    a.save(path, quality=96 if art else 94, method=6)
    print(name, a.size, path.stat().st_size)


def xy(pair):
    return tuple(round(x * UNIT) for x in pair)


def alpha(a, outline, blur=0):
    m = Image.new('L', a.size)
    ImageDraw.Draw(m).polygon([xy(p) for p in outline], 255)
    return m.filter(ImageFilter.GaussianBlur(blur * UNIT)) if blur else m


def cut(a, outline, blur=0):
    b = a.convert('RGBA')
    b.putalpha(alpha(a, outline, blur))
    return b.crop(b.getbbox())


def patch(a, outline, dx=0, dy=0, blur=1, source=None):
    # Specify the sample offset in artwork coordinates to align existing grain.
    sample = ImageChops.offset(source if source is not None else a, *xy((-dx, -dy)))
    a.paste(sample, mask=alpha(a, outline, blur))


def box(x, y, w, h):
    return [(x, y), (x+w, y), (x+w, y+h), (x, y+h)]


def dots(a, points, color, width=1):
    ImageDraw.Draw(a).line([xy(p) for p in points], color, width=width*UNIT)


def block(a, area, color):
    ImageDraw.Draw(a).polygon([xy(p) for p in area], color)


def fill(a, outline, color, spread):
    base = np.array(a).astype(float)
    values = np.array(color, dtype=float) + np.random.default_rng(7).normal(0, spread, (*base.shape[:2], 1))
    a.paste(Image.fromarray(values.clip(0, 255).astype('uint8')), mask=alpha(a, outline, .6))


def paste(a, b, x, y, w, h=None):
    b = b.resize(xy((w, h or b.height*w/b.width)), R.LANCZOS)
    a.paste(b, xy((x, y)), b if b.mode == 'RGBA' else None)


def sprite(key):
    return Image.open(LAB / 'art' / (key + '.png')).convert('RGBA')


def quay():
    a = plate('19-Summer-A-shore')
    # Repaint foliage behind the old clock and a stretch of open sea.
    patch(a, [(0,0),(187,0),(191,77),(147,87),(48,76),(0,79)], 430,600,3)
    patch(a, [(54,0),(208,0),(198,64),(129,80),(83,65)], 424,589,4)
    patch(a, [(1290,324),(1360,324),(1360,455),(1297,449)], -67, -74, 4)
    # Replace the walking figure with separate road and sunlit verge samples.
    patch(a, [(641,310),(702,303),(728,341),(722,439),(702,453),(645,454),(630,387)], 93,-19,5)
    patch(a, [(644,355),(702,324),(714,416),(693,429),(656,443),(631,394)], -70, 72, 6)
    # Rebuild the shoji panel. Track the slope of the door, boards and sill.
    patch(a, [(522,217),(546,203),(550,267),(524,278)], -16,7,.5)
    patch(a, [(541,193),(573,178),(575,239),(553,255),(541,264)], -178,82,.5)
    patch(a, [(523,265),(579,239),(579,253),(526,280)], -17,8,.5)
    patch(a, [(511,276),(584,242),(595,258),(587,281),(531,310),(514,298)], -69,32,.45)
    patch(a, [(523,277),(578,251),(589,257),(592,266),(521,301)], -87,40,.45)
    patch(a, [(524,292),(582,265),(584,279),(525,307)], -96,44,.6)
    # New cedar trim and rolled rush shade on the empty bay.
    block(a, [(526,188),(577,166),(577,238),(526,261)], '#714831')
    block(a, [(530,191),(574,171),(574,238),(530,257)], '#e9d9b9')
    for x in [530,544,559,574]:
        y = 191-(x-530)*.45
        dots(a,[(x,y),(x,y+65)],'#a8794f',2)
        dots(a,[(x+1,y),(x+1,y+65)],'#815134')
    for y in [197,214,231,248]:
        dots(a,[(531,y),(574,y-19)],'#ad855b',2)
    for x in [527,577]:
        y=188-(x-526)*.45
        dots(a, [(x,y),(x,y+72)],'#553729',2)
        dots(a, [(x+2,y),(x+2,y+71)],'#9a6641',2)
    block(a,[(526,258),(579,234),(579,250),(526,275)],'#926039')
    dots(a,[(526,258),(579,234)],'#603d28',2)
    dots(a,[(526,261),(579,237)],'#b77d51',1)
    for x in range(531,579,6):
        y = 261-(x-526)*.45
        dots(a,[(x,y),(x,y+11)],'#6a4530',1)
    dots(a,[(526,274),(579,250)],'#513929',2)
    dots(a,[(526,276),(579,252)],'#cb9766')
    # Restore the outer edge of the pot that was behind the watering can.
    dots(a,[(592,260),(593,272),(596,280),(603,281)],'#583625',2)
    dots(a,[(592,260),(607,261)],'#553826',2)
    # Cut out the boat so the tide can move beneath a separate mooring.
    hull = [(1066,441),(1078,442),(1085,448),(1150,452),(1171,458),
            (1202,473),(1245,488),(1242,510),(1205,539),(1152,532),
            (1100,511),(1079,491),(1067,465)]
    boat = cut(a, hull, .65)
    # Gradual color transition between the deeper channel and shoals.
    patch(a, [(1042,440),(1142,433),(1274,455),(1274,556),(1221,570),(1040,531)], 47,-244,5)
    patch(a, [(1086,517),(1222,525),(1256,537),(1227,571),(1119,560)], 20,72,8)
    # Complete the wooden deck, removing the gap behind the plant.
    patch(a,[(527,302),(582,277),(582,287),(549,303),(526,307)],-93,43,.3)
    save(a, 'quay')
    return boat


def hill():
    a = plate('18-M1.1-H3-town')
    wild = plate('18-M1.1-C-coast')
    # The upper bank and tide below the dock are continuous with the wild coast.
    patch(a, [(0,0),(246,0),(257,57),(132,60),(125,78),(1,85)], 0,0,.35,wild)
    patch(a, [(132,56),(243,56),(242,74),(137,73)], 125,1,.35)
    patch(a, [(133,49),(251,49),(246,63),(132,63)], 0,0,.6,wild)
    patch(a, [(1284,343),(1360,343),(1360,421),(1281,420)], 0,0,.3,wild)
    patch(a, [(0,686),(171,682),(170,765),(0,765)], 0,0, 2,wild)
    patch(a, [(845,116),(883,113),(886,147),(844,150)], 30,-16,3)
    patch(a, [(984,364),(1011,367),(1010,395),(976,394)], 23,25,2)
    patch(a, [(775,728),(817,733),(814,761),(770,760)], 47,-48,2)
    patch(a, [(577,384),(594,376),(659,379),(679,492),(631,518),(569,502)], -90,0,4)
    # Fan of limestone at the public wind-chime arbor.
    for r in range(3):
        n=7*(r+1)
        for i in range(n):
            angle = pi * (2*i+.37*r)/n
            start,end = angle+.025/(r+1),angle+(2*pi-.16)/n
            def arc(radius,t):
                return 612+radius*cos(t),469+radius*.54*sin(t)
            outline=[arc(14+r*28,start),arc(41+r*28,start),arc(41+r*28,end),arc(14+r*28,end)]
            block(a,outline,'#a48058')
            block(a,[(x,y-2) for x,y in outline],rng.choice(['#cec1a2','#d0ba98','#d6c5a4','#beaf92']))
            dots(a,[outline[2],outline[3]],'#b89c79',2)
    ImageDraw.Draw(a).ellipse(xy((597,459,627,474)),'#debb7d','#a6885f',3)
    patch(a,[(557,379),(667,377),(677,419),(581,417)],-33,0,2)
    paste(a,sprite('leaf'),573,346,77,61)
    # Open main gate with clean cobbles leading into the garden.
    patch(a, [(695,317),(778,315),(778,373),(694,376)], 4,61,1)
    dots(a,[(697,327),(697,372)],'#66412b',6)
    dots(a,[(699,330),(699,371)],'#b67d47',3)
    dots(a,[(775,323),(775,372)],'#714a2e',6)
    dots(a,[(776,326),(776,371)],'#ca9257',3)
    # The tower stands on the eastern bluff. Apertures and pennants are animated
    # in Pixi. The architecture never grants access to an unlisted interior.

    save(a, 'hill')


def tide():
    a = plate('18-M1.1-C-coast')
    for x,y,dx,dy in [(862,129,25,-15),(681,192,-53,6),(992,379,22,33),(953,605,-26,-27)]:
        patch(a,box(x-18,y-17,36,34),dx,dy,2.5)
    save(a, 'tide')


def morning(a):
    """Separate lit plate, outdoors graded in masks, sun through the shoji."""
    sky = plate('19-Summer-B-lane')
    w,h=a.size
    yy,xx=np.ogrid[:h,:w]
    x,y=xx/UNIT,yy/UNIT
    orig=np.array(a,dtype=np.float32)
    lit=orig*np.array([1.115,1.153,1.184])+np.array([5,7,10])
    r,g,b=orig.transpose(2,0,1)
    outside = (((x>=354)&(x<478)&(y>=219)&(y<322))|
               ((x>=753)&(x<897)&(y>=211)&(y<415))|
               ((x>1028)&(y<576)))
    water=outside & (b>r+9)&(b>g+6)&(b>53)
    for i, (p,q,k) in enumerate([(78,8,1.14),(118,65,1.50),(120,61,1.20)]):
        skycolor = np.clip(orig[:,:,i]*1.34+p+(np.minimum(y,281)-155)*.16,0,255)
        watercolor = np.clip(orig[:,:,i]*k+q+(b-96)*.4,0,255)
        lit[:,:,i]=np.where(water, np.where(y<281,skycolor,watercolor), lit[:,:,i])
    # Window light and the warm-edged shadow of the frame.
    mask=alpha(a,[(578,485),(737,462),(891,556),(763,641),(599,654),(641,576)],6)
    light=np.asarray(mask,dtype=float)/255
    for i,lum in enumerate([44,39,21]):
        lit[:,:,i] += light*lum
    day=Image.fromarray(lit.clip(0,255).astype('uint8'))
    # The island can be seen through the back window. Maintain physical frames.
    panel=sky.crop(xy((870,306,1120,482)))
    day.paste(panel.resize(xy((123,104)),R.LANCZOS),xy((355,218)))
    panel=sky.crop(xy((963,95,1315,380)))
    a1=day.copy()
    a1.paste(panel.resize(xy((215,169)),R.LANCZOS),xy((1173,112)))
    day.paste(a1,mask=alpha(a,[(1173,126),(1271,114),(1314,123),(1360,114),(1360,280),(1173,280)],1))
    save(day,'day')


def lane():
    # A jacket illustration for the title only. Not an in-world actor or scene.
    a=plate('19-Summer-B-lane')
    patch(a,[(0,0),(206,0),(202,100),(18,96),(0,75)],60,99,1)
    patch(a,[(0,0),(190,0),(194,108),(34,115),(0,86)],78,0,3,
          ImageOps.mirror(a.crop(xy((0,0,354,196)))).crop(xy((0,0,1360,765))))
    patch(a,[(1289,342),(1360,342),(1360,421),(1290,418)],-183,0,2)
    # Replant foreground leaves in the top corner.
    b=sprite('baytree').crop((3,0,173,95))
    paste(a,b,-91,-67,350,170)
    save(a,'lane')


def field_tile(stage):
    b=Image.new('RGBA',(96,96))
    d=ImageDraw.Draw(b)
    def draw(pts,color):
        d.polygon(pts,fill=color)
    def line(pts,color,w=1):
        d.line(pts,fill=color,width=w)
    def oval(x,y,rx,ry,color):
        d.ellipse((x-rx,y-ry,x+rx,y+ry),fill=color)
    def blossom(x,y,s):
        line([(x+1,y),(x+2,y+6*s),(x-2,y+12*s),(x,y+19*s)],'#31432e',max(2,int(3*s)))
        line([(x,y),(x+1,y+6*s),(x-3,y+12*s),(x-1,y+19*s)],'#98ba46',max(1,int(1.5*s)))
        for k in [-1,1]:
            v=y+s*(12-3*k)
            draw([(x,v),(x+k*4*s,v-5*s),(x+k*10*s,v-5*s),(x+k*7*s,v),(x,v+2*s)],'#395036')
            draw([(x,v),(x+k*4*s,v-4*s),(x+k*9*s,v-5*s),(x+k*5*s,v-1*s)],'#91b752')
        for dy,c,r in [(1,'#784c5a',4.8),(0,'#e28c93',4.4),(-1,'#ffe0c4',4.0),(-1.5,'#fff6de',3.2)]:
            for i in range(5):
                u=pi*i*2/5-pi/2
                oval(x+cos(u)*5*s,y+(sin(u)*5+dy)*s,r*s,r*s,c)
        oval(x,y,3*s,3*s,'#ac5332')
        oval(x,y-1,2*s,2*s,'#fbc551')
        oval(x-1,y-2,1*s,1*s,'#fffcca')
    if stage==5:
        blossom(47,36,2.1)
        return b
    if stage in [6,7]:
        if stage==7:
            for x,y in [(33,29),(58,28),(43,19)]:
                line([(x,y),(46,68)],'#527038',3)
                blossom(x,y,1.35)
        for n,c in [(0,'#483945'),(2,'#4598a0'),(4,'#89ccbf')]:
            draw([(39+n,47+n),(56-n,47+n),(56-n,58),(64-n,70),(61-n,84-n),
                (54,89-n),(40,89-n),(32+n,83),(31+n,70),(39+n,59)],c)
        oval(47,48,11,4,'#50444a')
        oval(47,47,10,3,'#9bbfbd')
        oval(47,47,8,2,'#367577')
        line([(36,74),(45,78),(57,77),(60,74)],'#f4d693',3)
        line([(42,64),(38,72)],'#fff9d2',3)
        return b
    draw([(2,70),(12,41),(83,41),(94,69),(94,86),(3,86)],'#593923')
    for left,right,y,shade,highlight in [(13,82,43,'#ac6031','#f9c773'),(4,92,75,'#b06a38','#e9ab5d')]:
        d.rectangle((left,y,right,y+8),shade)
        line([(left,y),(right,y)],highlight,2)
    draw([(7,71),(14,48),(80,48),(88,71)],'#754933' if stage<2 else '#613d32')
    for i in range(127):
        x,y=rng.randrange(15,82),rng.randrange(48,70)
        line([(x,y),(x+rng.randrange(1,4),y)],rng.choice(['#9f6841','#593735','#c88e58','#805339']))
    for x in [7,87]:
        d.rectangle((x-3,67,x+3,87),'#52362c')
        d.rectangle((x-2,68,x+2,85),'#cd8b48')
        d.rectangle((x-2,68,x+2,71),'#f3c271')
        oval(x,76,1,1,'#634434')
    for x,y in [(26,59),(49,57),(68,59),(41,68),(59,67)]:
        if stage==1:
            oval(x,y,4,3,'#583732')
            oval(x,y-1,3,2,'#efbb64')
        if stage>=2:
            line([(x,y),(x-1,y-10)],'#2c5030',2)
            for k in [1,-1]:
                oval(x+4*k,y-8,5,3,'#41512a')
                oval(x+4*k,y-9,4,2,'#aacb45')
        if stage==3:
            line([(x,y-4),(x,y-18)],'#446635',3)
            oval(x,y-19,4,6,'#a85248')
            oval(x-1,y-20,3,4,'#f28580')
        if stage==4:
            blossom(x,y-24,1.21)
    return b


def room():
    a = plate('19-Summer-C-letter')
    patch(a,[(0,0),(204,0),(205,78),(98,86),(0,94)], 296,0,2)
    patch(a,box(1056,204,64,50),163,0,5)
    patch(a,box(1058,205,57,51),152,0,2)
    # Continuous water, coastal hedge and veranda seen through the open door.
    patch(a,box(798,283,101,132), 396,0,.5)
    patch(a,box(796,294,101,52), 370,-4,.4)
    patch(a,box(798,343,101,68), -41,0,.25)
    patch(a,box(833,344,65,67), -36,0,.4)
    patch(a,box(795,414,104,47), -38,0,.3)
    patch(a,[(797,436),(898,435),(898,548),(754,467)], 269,69,.55)
    # Rebuild the receding boards between the doors, along their vanishing lines.
    floor=[(752,414),(896,414),(896,546),(752,466)]
    fill(a,floor,(127,91,66),3.5)
    shape=alpha(a,floor)
    planks=a.copy()
    for i in range(12):
        y=415+i*10
        dots(planks,[(751,y),(899,y-(i*.88+2))], '#604332',1)
        dots(planks,[(751,y+2),(899,y-i*.88)], '#9a7251',1)
        for j in range(7):
            x=rng.randint(752,887)
            z=y+rng.randint(3,9)-(i*.88+2)*(x-751)/148
            dots(planks,[(x,z),(x+rng.randint(4,23),z-1)],rng.choice(['#946643','#6e4a37']),1)
    block(planks,[(752,414),(896,414),(896,432),(752,451)],'#554743')
    for k in range(4):
        dots(planks,[(752,415+k*10),(895,414+k*6)],'#372f31',1)
    a.paste(planks,mask=shape)
    for i,c in enumerate(['#342823','#74432c','#9d6849','#523224']):
        dots(a,[(750,462+i*2),(896,543+i*2)],c,2)
    dots(a,[(897,275),(897,550)],'#3b2924',2)
    # Shelves and floor mat behind the table; the book is an independent sprite.
    patch(a,[(521,369),(552,363),(552,440),(521,441)],-46,2,0)
    patch(a,[(553,365),(600,364),(618,430),(553,437)],45,0,.5)
    patch(a,[(536,433),(612,430),(620,472),(536,495)],74,-4,.6)
    patch(a,[(486,457),(549,448),(559,499),(511,540),(469,502)], -55,1,.5)
    # Table face, bottom board, tabletop and right leg are reconstructed first.
    patch(a,[(513,483),(599,470),(650,549),(576,571),(517,566)],112,-5,.5)
    patch(a,[(516,513),(633,502),(643,547),(580,568),(519,556)],14,53,1)
    mat=[(484,469),(578,466),(642,552),(519,561)]
    fabric=a.copy()
    patch(fabric,[(480,466),(590,449),(644,554),(501,564)],-42,57,0)
    a.paste(fabric,mask=alpha(a,mat))
    # Physical tatami border and soft cushion at the opposite end.
    dots(a,[(562,462),(667,581)],'#5c5431',6)
    dots(a,[(569,464),(673,581)],'#99864f',2)
    pillow=cut(a,[(272,520),(342,520),(351,524),(363,565),(355,571),(273,571),(265,565)],1)
    paste(a,ImageOps.mirror(pillow),510,509,106,51)
    for x in [376,532]:
        block(a,[(x,522),(x+15,522),(x+14,568),(x+8,571),(x,569)],'#422921')
        block(a,[(x+2,525),(x+10,524),(x+10,567),(x+2,567)],'#815135')
    block(a,[(368,515),(554,510),(554,528),(375,533)],'#4d3022')
    dots(a,[(374,526),(551,522)],'#805134',3)
    block(a,[(470,460),(528,458),(556,515),(483,521)],'#533424')
    patch(a,[(475,464),(528,461),(553,513),(491,517)],-85,0,.35)
    block(a,[(510,464),(526,463),(552,513),(534,514)],'#af7144')
    dots(a,[(494,461),(527,460),(555,511)],'#5d3523',2)
    dots(a,[(445,520),(553,515)],'#633622',3)
    dots(a,[(476,518),(552,513)],'#e1a865',1)
    paste(a,sprite('openbook'),478,469,59,34)
    # Repair the empty right end of the bookcase. Match the three tatami
    # bindings rather than blurring the static reader into the floor.
    fill(a,[(525,437),(637,435),(670,485),(672,528),(607,526),(555,488),(527,471)],(182,151,96),4)
    for k in range(45):
        x=529+k*3
        y=438-(x-529)*.03
        dots(a,[(x,y),(x+28,y+34)],rng.choice(['#ab8757','#b79460','#c5a268']),1)
    for k in range(25):
        x=572+k*3
        dots(a,[(x,471),(x+44,522)],'#c5a268' if k%2 else '#ab8757',1)
    dots(a,[(536,470),(684,465)],'#69683e',4)
    dots(a,[(540,471),(689,466)],'#aa955f',1)
    dots(a,[(569,466),(676,573)],'#625732',6)
    dots(a,[(576,467),(684,574)],'#938755',2)
    dots(a,[(521,438),(647,434)],'#473327',5)
    dots(a,[(521,442),(645,438)],'#89603e',3)
    dots(a,[(554,345),(554,431)],'#3d2d25',6)
    dots(a,[(553,348),(553,432)],'#795032',2)
    dots(a,[(548,366),(666,366)],'#39291e',5)
    dots(a,[(548,370),(665,370)],'#795538',3)
    dots(a,[(552,391),(603,390)],'#463325',3)
    paste(a,sprite('pot'),542,402,74,55)
    paste(a,sprite('mint'),550,373,63,53)
    dots(a,[(489,461),(530,460),(554,512)],'#62382a',3)
    dots(a,[(490,463),(527,462)],'#cc9864',2)
    # The open bay is a single contiguous strip of sky, ocean and bush.
    source=plate('19-Summer-C-letter')
    patch(a,box(1053,201,76,62),169,0,1.5,source)
    patch(a,[(789,282),(898,282),(898,412),(792,412)],-2,0,.5,
          source.crop(xy((1174,280,1310,340))).resize(xy((136,133)),R.NEAREST).crop(xy((-786,-282,574,483))))
    patch(a,box(759,347,138,68),0,0,0,
          source.crop(xy((754,345,795,414))).resize(xy((141,68)),R.NEAREST).crop(xy((-756,-347,604,418))))
    # Timber jamb with a view of the light across the water.
    dots(a,[(849,231),(849,370)],'#30252a',9)
    dots(a,[(852,228),(852,368)],'#5c4233',2)
    save(a,'room')
    morning(a)


def cast():
    a = Image.new('RGBA',(768,1920))
    def stamp(b,col,row):
        a.paste(b,(col*192,row*192))
    stamp(Image.open(LAB/'dist/traveler-directions.png'),0,0)
    stamp(Image.open(LAB/'traveler.png'),0,4)
    for i, key in enumerate(['sage','star','tide','whale']):
        b = Image.open(ROOT/f'tmp/pixel_chars/ema-trio/pixi/{key}-192-idle.png').convert('RGBA')
        stamp(b,i,5)
        blink = b.copy()
        # Eyelids use the character's own face color, avoiding a rigid full-body
        # squash or vertical slide for idle poses.
        for x in [85,105]:
            y=76 if i==1 else 70
            if i==3:
                y=68
            color=b.getpixel((x,y+7))
            if color[0]<180: continue
            ImageDraw.Draw(blink).ellipse((x-5,y-6,x+5,y+5),color)
            ImageDraw.Draw(blink).arc((x-5,y-3,x+5,y+3),0,180,'#533536',2)
        stamp(blink,i,6)
        if i<3:
            walk = Image.open(LAB/f'dist/{key}-directions.png')
            for row in range(3):
                stamp(walk.crop((0,row*192,192,(row+1)*192)),i,7+row)
    save(a,'cast',True)


def props(boat):
    a=Image.new('RGBA',(1536,1536))
    tiles=['seashell','white-shell','windchime','chest','hook','workbench','rack','bedplot',
           'tower','beacon','tidepool','bulletin','board','openbook','stove','bicycle',
           'leaf','bench','windowbox','jug','journal','book','mint','shelf',
           'lamp','bed','desk','kettle','bluecup','whitecup','bread','bucket',
           'apples','seaweed','dried-fish','kitchen','bedroom','study','window','cabinet',
           'house','stall','elm','sand','window','cabinet','rice','carafe']
    for i,key in enumerate(tiles):
        b = boat if key=='bicycle' else sprite(key)
        w,h=b.size
        b=b.resize((round(w*186/max(w,h)),round(h*186/max(w,h))),R.LANCZOS)
        a.paste(b,(i%8*192+(192-b.width)//2,i//8*192+(192-b.height)//2))
    # Hand-built effects and painted sprite elements. One logical texel grid
    # keeps the same scale under a Retina display and low resolution WebGL.
    def effect(i,b):
        a.paste(b,((i%8)*192,i//8*192))
    x,y=np.meshgrid(np.linspace(-1,1,192),np.linspace(-1,1,192))
    d=np.sqrt(x*x+y*y)
    for k,color,value in [(48,'#422337',np.clip(1.65-d*1.8,0,.55)),
                          (49,'#ffdc7a',np.maximum(0,1-d)**1.7),
                          (50,'#fffcde',(1-d).clip(0,1)**2),
                          (51,'#fffce2',np.clip(1-np.abs(d-.86)*25,0,1))]:
        b=Image.new('RGBA',(192,192),color)
        b.putalpha(Image.fromarray((value*255).astype('uint8')))
        effect(k,b)
    for k in range(52,57):
        b=Image.new('RGBA',(32,32))
        draw=ImageDraw.Draw(b)
        if k==52:
            draw.polygon([(16,0),(18,13),(30,16),(18,18),(16,31),(13,18),(1,16),(13,13)],'#fff7c3')
            draw.rectangle((14,14,17,17),'white')
        if k==53:
            draw.line([(3,16),(9,14),(18,16),(25,14),(28,15)],'#ebffef',2)
            draw.line([(15,19),(21,18)],'#b6ffef',1)
        if k==54:
            draw.line([(0,17),(4,13),(9,13),(15,19),(21,14),(26,14),(31,18)],'#fff9db',2)
        if k==55:
            draw.ellipse((7,12,23,21),'#fffce1')
            draw.ellipse((4,4,14,18),'#fff1bb')
            draw.ellipse((18,4,27,18),'#fff1ba')
        if k==56:
            draw.line([(19,0),(12,30)],'#b3e6ff',2)
        effect(k,b.resize((192,192),R.NEAREST))
    for k,color in enumerate(['#1b295d','#ffc662','#907b99','#ffe5b2','#091a3a','#fff7cc','#3b7e77'],57):
        effect(k,Image.new('RGBA',(192,192),color))
    # Game-only plant, vase and mooring. Replace unused scenic swatches.
    for k,step in enumerate([0,1,2,3,4,5,6,7]):
        effect([34,35,36,37,38,39,41,42][k],field_tile(step).resize((192,192),R.NEAREST))
    rope=Image.new('RGBA',(192,192),'#b0986e')
    effect(43,rope)
    save(a,'props',True)


if __name__ == '__main__':
    boat = quay()
    room()
    lane()
    hill()
    tide()
    props(boat)
    if '--cast' in sys.argv:
        cast()
