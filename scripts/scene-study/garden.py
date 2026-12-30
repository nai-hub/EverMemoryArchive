"""Local-only art direction study. Isolate single objects from EMA's design boards.
No concept sheet, UI, building interior, map screenshot or baked-in actor is a runtime layer.
"""
from functools import lru_cache
from math import cos, sin, pi
from random import Random
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageOps
import numpy as np
from characters import ROOT, RAW
from terrain import M, OX, OY, W, H, px, make_ground, bank
R=Image.Resampling


@lru_cache(4)
def board(name):
    return Image.open(ROOT/'EMA-concepts'/('18-M1.1-'+name+'.jpg')).convert('RGB')


def part(name, points, holes=()):
    """Cut along a silhouette. Keep the local parts separate from the painted ground."""
    src=board(name)
    mask=Image.new('L',src.size)
    d=ImageDraw.Draw(mask)
    d.polygon(points,255)
    for hole in holes:d.polygon(hole,0)
    box=mask.getbbox()
    im=src.crop(box)
    im.putalpha(mask.crop(box))
    return im


def house():
    # Outer wall, chimney and porch stairs share a registration point at the sill.
    src='I-house'
    roofline=[(269,480),(278,435),(290,269),(288,262),(291,247),(748,245),
              (749,203),(814,203),(815,244),(868,244),(871,263),(868,267),
              (879,394),(927,412),(970,429),(976,546),(975,563),(966,566),
              (856,525),(852,502),(788,501),(774,515),(648,398),(523,516),
              (498,501),(291,502),(273,497)]
    tiled=part(src,roofline)
    lower=[(295,770),(297,666),(304,660),(303,491),(497,490),(649,387),
           (789,492),(861,493),(854,586),(854,655),(865,663),(866,790),
           (856,790),(851,829),(827,830),(826,792),(768,792),(765,827),
           (748,833),(745,797),(738,799),(739,857),(558,860),(561,794),
           (544,792),(544,832),(525,832),(525,793),(331,791),(330,826),
           (307,830),(304,790),(294,790)]
    front=part(src,lower)
    logs=part(src,[(851,497),(955,540),(956,716),(937,717),(935,705),(862,714),
                   (858,695),(858,608),(882,604),(889,594),(906,595),(912,601),
                   (918,600),(927,605),(936,627),(934,576),(930,564),(909,551),
                   (856,549)], [[(858,526),(858,545),(894,545)]])
    # An ivy trail crosses the eave and continues down the corner post.
    ivy=part(src,[(264,480),(270,443),(278,430),(294,437),(294,477),(300,496),
                  (309,504),(326,507),(320,712),(300,738),(280,740),(283,714),
                  (286,682),(282,660),(287,642),(280,632),(288,614),(283,604),
                  (291,589),(286,571),(289,550),(284,541),(274,528),(284,511),(276,491)])
    return {'wall':(front,294,387),'logs':(logs,851,497),'ivy':(ivy,264,430),'roof':(tiled,269,203)}


def elm():
    # The boundary follows leaf clusters rather than the silhouette of a green oval.
    im=part('C-coast',[(184,266),(191,259),(185,250),(192,234),(197,230),(201,215),
        (211,210),(215,193),(224,185),(224,174),(232,164),(233,153),(247,150),
        (251,141),(265,138),(272,130),(280,129),(293,116),(304,119),(322,102),
        (337,104),(343,108),(351,106),(358,111),(369,114),(376,111),(392,120),
        (399,137),(415,142),(425,151),(433,144),(441,152),(451,168),(452,181),
        (445,193),(458,193),(463,206),(465,216),(474,220),(476,230),(485,237),
        (482,252),(491,262),(495,276),(487,285),(482,297),(487,304),(494,317),
        (488,326),(487,341),(474,348),(468,360),(458,362),(455,375),(431,383),
        (417,397),(393,401),(385,396),(383,402),(362,424),(359,457),(364,475),
        (385,493),(379,499),(358,496),(365,516),(355,517),(337,503),(324,517),
        (301,516),(318,494),(291,497),(294,487),(315,470),(318,422),(289,391),
        (278,394),(252,393),(247,386),(231,378),(216,368),(212,362),(204,359),
        (199,347),(189,340),(190,329),(185,319),(192,301),(189,290),(180,278)],
        [[(363,387),(374,381),(390,383),(361,408)],[(300,383),(314,382),(319,390),(319,402)]])
    return im


def shrub():
    im=part('C-coast',[(871,887),(876,871),(872,851),(882,840),(884,828),
       (895,818),(892,806),(910,808),(921,799),(920,789),(937,797),(944,799),
       (953,787),(969,795),(981,795),(987,805),(998,812),(1000,831),(1011,832),
       (1015,849),(1025,852),(1026,866),(1032,879),(1026,890),(1030,899),
       (1018,918),(1004,933),(986,945),(962,941),(947,948),(936,940),(911,941),
       (901,936),(890,924),(881,921),(881,908),(873,901)])
    return im


def dock():
    return part('H3-town',[(1923,1234),(1940,1082),(1943,1075),(1979,1070),
        (1980,1060),(2017,1054),(2023,1040),(2057,1039),(2057,997),(2068,987),(2085,987),
        (2095,997),(2095,1038),(2264,1038),(2264,996),(2275,989),(2291,991),(2300,1001),
        (2300,1038),(2464,1038),(2464,995),(2476,987),(2490,988),(2501,996),(2501,1038),
        (2516,1038),(2526,1073),(2544,1083),(2551,1076),(2556,1080),(2546,1093),(2528,1090),
        (2547,1199),(2537,1202),(2537,1215),(2516,1215),(2516,1260),(2503,1267),(2487,1265),
        (2478,1259),(2478,1215),(2302,1215),(2301,1261),(2290,1269),(2277,1269),(2264,1262),
        (2263,1215),(2091,1214),(2090,1260),(2079,1267),(2066,1266),(2054,1259),(2053,1216),
        (2016,1215),(1999,1229),(1961,1241),(1941,1240)])


def boat():
    return part('H3-town',[(2334,931),(2347,927),(2367,909),(2396,893),(2442,881),(2442,869),
        (2450,864),(2457,873),(2462,861),(2470,863),(2473,872),(2531,854),(2560,846),(2587,861),
        (2601,851),(2613,858),(2611,871),(2632,888),(2626,905),(2608,929),(2573,951),(2538,967),
        (2499,984),(2465,996),(2421,1003),(2372,1003),(2358,985),(2345,947),(2339,946)])


def bluestone():
    return part('C-coast',[(1286,872),(1295,841),(1307,813),(1333,794),(1358,788),(1380,799),
         (1396,825),(1406,850),(1415,874),(1405,889),(1387,896),(1327,901),(1309,890)])


def bluehouse():
    return part('H3-town',[(1165,360),(1193,163),(1202,160),(1581,160),(1588,168),(1585,182),
         (1605,358),(1586,371),(1584,516),(1566,540),(1515,539),(1518,551),(1501,564),
         (1427,568),(1418,553),(1422,538),(1399,538),(1399,551),(1325,551),(1332,524),
         (1325,510),(1313,510),(1304,525),(1185,522),(1188,376),(1176,382)])


def shop():
    return part('H3-town',[(144,1110),(164,936),(172,930),(590,929),(599,934),
        (611,1111),(601,1129),(598,1206),(648,1208),(662,1261),(660,1307),
        (636,1309),(636,1370),(557,1370),(555,1339),(428,1341),(420,1332),(382,1331),
        (376,1384),(364,1384),(363,1367),(296,1367),(284,1345),(260,1332),(265,1320),
        (248,1304),(234,1303),(221,1286),(200,1280),(175,1278),(162,1267),(130,1275),
        (95,1278),(93,1233),(117,1176),(166,1176),(167,1126)])


def postbox():
    return part('I-house',[(887,806),(886,759),(890,740),(899,731),(911,727),(924,729),
        (935,739),(942,753),(943,810),(923,810),(923,872),(912,880),(905,874),(905,810),(888,810)])


def light():
    return part('H3-town',[(223,647),(246,632),(248,625),(254,621),(260,627),
         (260,632),(283,647),(283,656),(275,658),(274,686),(282,691),
         (281,697),(253,711),(225,696),(225,685),(232,682),(232,659),(223,656)])


def picket(tilt):
    """An individual cedar post and two horizontal tenons. Stack along either slope."""
    im=Image.new('RGBA',(58,108))
    d=ImageDraw.Draw(im)
    for y in (35,66):
        dy=tilt
        d.polygon([(12,y),(58,y-dy),(58,y-dy+16),(12,y+16)],'#825137','#482f2b',3)
        d.line([(13,y+3),(58,y+3-dy)],'#c49559',2)
        d.line([(13,y+11),(58,y+11-dy)],'#633c2c',3)
    d.polygon([(2,102),(2,13),(11,3),(18,3),(27,12),(27,102),(16,107)],'#995a39','#4c332b',3)
    d.polygon([(4,14),(12,5),(18,5),(22,11),(12,11),(8,24),(7,96),(4,99)],'#d3a565')
    d.polygon([(20,9),(24,11),(25,100),(17,103)],'#71412c')
    d.line([(11,17),(11,56),(9,86)],'#b87b49',2)
    for y in (37,70):
        d.ellipse((10,y,15,y+4),'#5d4031')
        d.ellipse((10,y,13,y+2),'#dcb273')
    return im


def flora():
    return {
      'elm':elm(),'rose':shrub(),'box':postbox(),'beacon':light(),'stone':bluestone(),
      'seashell':part('C-coast',[(1702,262),(1708,248),(1719,240),(1734,240),(1744,248),
                              (1747,265),(1737,277),(1725,278),(1711,271)]),
      'starfish':part('H3-town',[(1700,1211),(1711,1207),(1707,1180),(1719,1184),
                   (1732,1202),(1753,1185),(1759,1190),(1751,1209),(1775,1224),
                   (1773,1230),(1746,1229),(1734,1252),(1726,1244),(1725,1228),(1700,1226)]),
      'windowbox':part('I-house',[(352,843),(354,819),(368,813),(365,806),(385,801),
                 (397,788),(410,799),(429,803),(447,787),(458,783),(470,801),(482,796),
                 (492,811),(503,819),(495,875),(358,876)]),
      'gate':part('H3-town',[(1390,752),(1390,652),(1396,644),(1407,644),(1413,651),(1413,664),
                      (1440,653),(1468,645),(1500,647),(1534,662),(1536,649),(1543,643),
                      (1551,644),(1556,652),(1556,752),(1536,752),(1534,742),(1413,742),(1410,751)]),
      'dock':dock(),'boat':boat(),'cottage':bluehouse(),'stall':shop(),
      'fence':picket(0),'slope':picket(18)
    }


def flowers(land,rand):
    d=ImageDraw.Draw(land,'RGBA')
    for i in range(225):
        x=rand.uniform(-98,840)
        y=rand.uniform(-75,840)
        if x>float(bank(np.array([y]))[0])-20:continue
        # Leave the paving unplanted.
        if (300<x<910 and 373<y<550 or 385<x<534 and y>495 or
            173<x<452 and 638<y<742 or 650<x<817 and 203<y<407 or
            269<x<383 and y>287 and y<420):continue
        r=rand.uniform(4,12)
        for a in [-1.1,-.7,-.24,.4,.89,1.2]:
            h=r*rand.uniform(.8,1.45)
            u,v=x+h*sin(a),y-h*cos(a)
            k=h*.13
            d.polygon([px(x-k*.6,y),px((u+x)/2-k,(v+y)/2-2),px(u,v),px((u+x)/2+k,(v+y)/2),px(x+k*.3,y)],
                       rand.choice(['#688541cc','#738645ca','#dfdd7a8b','#8d9b4882']))
        if rand.random()>.39:continue
        shade=rand.choice([('#faf6dc','#feffff','#e6aa4a'),('#ffbd60','#ffe57e','#9b572d'),
                           ('#ffebba','#fffcec','#e18c42'),('#ec8d89','#ffc4a5','#efcb63')])
        for _ in range(rand.randint(2,4)):
            u,v=x+rand.uniform(-9,9),y+rand.uniform(-9,8)
            radius=rand.uniform(2,4.4)
            d.line((px(u,v),px(u-1,v+8)), '#57783a',2)
            d.ellipse((px(u-5,v+6),px(u,v+8)),'#48633d')
            d.ellipse((px(u-4,v+5),px(u,v+7)),'#96ad4b')
            for j in range(5):
                a=j*2*pi/5
                t,w=radius*.64,radius*.79
                p,q=u+cos(a)*radius,v+sin(a)*radius*.71
                d.ellipse((px(p-w,q-t),px(p+w,q+t+1)), '#87674757')
                d.ellipse((px(p-w,q-t),px(p+w,q+t)),shade[j%2])
            d.ellipse((px(u-radius*.59,v-radius*.43),px(u+radius*.59,v+radius*.46)),shade[2])


def painted(im, name):
    # Clean the registration matte and restore the dark cut edge on irregular silhouettes.
    a=np.array(im)
    r,g,b,alpha=a.astype('f').transpose(2,0,1)
    y,x=np.mgrid[:im.height,:im.width]
    if name == 'rose':
        reject=(r>b+43)&(g<=r+29)
        reject = reject & ((g>102)|(r>g+15))
        if name=='rose':reject|=(r>g+6)&(r>b+23)&(y<52)
        reject&=(y<55)|(x<21)|(x>138)
        a[reject,3]=0
    if name=='elm':
        # Only remove stray lawn around the outer edge. Yellow leaves inside stay opaque.
        matte = im.getchannel('A').filter(ImageFilter.MinFilter(15))
        outer = np.asarray(matte) < 48
        a[outer & (g>r) & (r>b+46) & (r>116),3]=0
    if name=='starfish':
        a[(r-g<55)&(r>212),3]=0
    if name=='beacon':
        a[((y<37)&(abs(x-30)>y+4))|((y>37)&(y<61)&(abs(x-30)>23)),3]=0
    if name=='boat':
        a[(g>r+1)&(b>=r),3]=0
    if name in ['beacon','box','seashell']:
        a[(g>r+2)&(g>b+33),3]=0
    if name=='stone':
        a[(r>b+57)&(g>b+22),3]=0
    if name=='windowbox':
        a[(y<20)&(r<160)&(g<95)&(b<88),3]=0
    if name=='stall':
        # Rebuild the lower left corner where the tree in the study occluded the bench.
        im=Image.fromarray(a)
        patch=im.crop((209,403,264,439))
        for off in [168,123,87]:
            im.paste(patch,(off,403))
        im.paste(im.crop((247,436,289,447)),(84,438))
        return im
    if name=='cottage':
        # Repair the feet of the wall behind the clothesline. The line is a separate asset.
        im=Image.fromarray(a)
        patch=im.crop((168,342,228,389)).convert('RGB')
        for off in (22,76,130):
            im.paste(patch,(off,342))
        return im
    return Image.fromarray(a)


def atmosphere(im, strength=1):
    """Gentle warmer highlights and a cooler contact edge."""
    a=np.array(im)
    h,w=a.shape[:2]
    y,x=np.mgrid[0:h,0:w]
    f=np.maximum(0,.6-y/h)*.8+x/w*.35
    a[:,:,:3]=np.clip(a[:,:,:3].astype('f') + strength*(
        np.array([9,4,-6])[None,None,:]*f[:,:,None]+np.array([-1,-.5,2])),0,255)
    return Image.fromarray(a)


def shadow(land,x,y,w,h,opacity=85):
    # A tight umbra and a soft penumbra both sit below the feet of the casting object.
    for s,t in [(1.25,.25),(.99,.6),(.82,.37),(.6,.3)]:
        ImageDraw.Draw(land,'RGBA').ellipse((px(x-w*s/2,y-h*s/2),px(x+w*s/2,y+h*s/2)),
                                           (45,32,57,round(opacity*t)))


def bay(land, pictures):
    """Compose the outdoor scale references. The trial does not implement interior mode."""
    layers=[]
    rand=Random(6243)
    def add(ref,x,y,w,depth=None,h=None):
        im=pictures[ref]
        h=h or w*im.height/im.width
        layers.append(dict(assetRef=ref,x=round(x,2),y=round(y,2),width=round(w,2),height=round(h,2),
                           depth=depth if depth is not None else round(y+h,2)))
    def tree(x,y,w,ref='elm'):
        im=pictures[ref]
        shadow(land,x-7,y-1,w*.94,w*.36,88)
        add(ref,x-w/2,y-w*im.height/im.width,w,y)
    def rose(x,y,w,ref='rose'):
        im=pictures[ref]
        shadow(land,x-4,y-4,w*.91,w*.32,66)
        add(ref,x-w/2,y-w*im.height/im.width,w,y)
    def rail(x,y,count,tilt=False,step=20):
        for i in range(count):
            u=x+i*step
            v=y-i*(8.1 if tilt else 0)
            shadow(land,u-1,v-1,24,9,43)
            add('slope' if tilt else 'fence',u-6,v-52,26.5,v,52)
    def rock(x,y,w,wet=False):
        if wet:
            draw=ImageDraw.Draw(land,'RGBA')
            for r in [1,1.28,1.57]:
                a=round(225/r**2)
                draw.arc((px(x-w*r*.53,y-w*r*.26),px(x+w*r*.53,y+w*r*.14)),
                         333 if r<1.1 else 4,179 if r<1.5 else 94,fill=(205,253,246,a),width=2)
                draw.arc((px(x-w*r*.56,y-w*r*.26),px(x+w*r*.56,y+w*r*.2)),200,245,fill=(222,249,246,a),width=2)
        shadow(land,x-1,y+1,w,12,66)
        add('stone',x-w/2,y-w*(.49 if wet else .75),w,y,w*(.49 if wet else .75))
    # Woodland edge and its paths are laid out independently of the reference pictures.
    flowers(land,rand)
    for i in range(12):
        tree(-107+82*i,rand.randrange(32,93),rand.randrange(112,187),rand.choice(['elm','linden','baytree']))
    for loc in [(25,176,160,'baytree'),(113,124,143,'elm'),(246,112,169,'linden'),
                (369,133,137,'baytree'),(492,133,141,'elm'),(577,178,181,'linden'),
                (817,82,142,'elm'),(836,169,115,'baytree')]:
        tree(*loc)
    for x,y,w in [(66,182,62),(118,185,63),(511,145,47),(507,208,42),(882,223,52),
                  (574,184,53),(675,103,65),(764,98,53),(70,574,64),(31,464,54)]:
        rose(x,y,w,'leaf')
    rail(27,209,8)
    rail(439,196,9)
    rail(561,297,3)
    rail(815,230,2)
    rail(541,349,8)
    rail(790,345,3,True)
    rail(20,567,17)
    rail(536,722,7)
    rail(667,720,6,True)
    rail(-85,733,8,True)
    for x,y in [(559,668),(610,623),(767,650),(826,248),(580,290),(878,291),
                (469,215),(501,235),(573,126),(166,430),(94,284),(494,381)]:
        rose(x,y,rand.randint(48,66),rand.choice(['leaf','pink','snow']))
    for x,y,w in [(52,234,87),(-9,257,71),(872,158,60),(316,599,63),(537,380,48),
                  (554,401,61),(796,338,50),(490,384,63),(531,387,50),
                  (597,340,46),(827,302,48),(868,272,35),(800,326,39),
                  (100,418,65),(153,409,74),(299,553,66),
                  (574,690,78),(655,683,77),(690,675,75),(742,648,72),
                  (158,789,79),(283,780,65),(796,612,55),(355,810,64)]:
        rose(x,y,w,rand.choice(['rose','pink','snow','leaf']))
    for x,y,w in [(931,109,33),(909,134,22),(936,139,16),(908,311,44),(876,359,55),
                  (852,401,36),(894,380,27),(879,415,18),(865,606,58),(893,604,21),
                  (838,689,35),(776,722,47),(755,754,64),(793,754,24)]:
        rock(x,y,w)
    for x,y,w in [(1120,110,47),(1273,246,52),(1301,259,21),(1193,293,29),(1103,348,32),
                  (982,738,37),(1236,685,52),(1167,763,30),(1330,710,21)]:
        rock(x,y,w,True)
    for x,y,w,ref in [(941,191,24,'seashell'),(933,366,19,'starfish'),(913,643,25,'starfish'),
                      (999,625,21,'seashell'),(855,753,29,'seashell'),(934,324,18,'seashell'),
                      (936,562,18,'seashell'),(960,203,28,'starfish')]:
        shadow(land,x+w*.4,y+w*.76,w,6,39)
        add(ref,x,y,w)
    # Tidal pool inside the cove. Broken, interlocking stones surrounding a deeper pocket.
    d=ImageDraw.Draw(land,'RGBA')
    for radius in range(90,0,-1):
        t=radius/90
        c=(round(41+91*t),round(134+59*t),round(140+36*t),218)
        d.ellipse([px(1017-radius,285-radius*.51),px(1017+radius,285+radius*.51)],c)
    for i in range(34):
        a=rand.random()*2*pi
        r=(.4+.4*rand.random())
        x,y=1017+86*r*cos(a),282+42*r*sin(a)
        d.ellipse((px(x-8,y-5),px(x+10,y+4)),(112,153,153,126))
        d.arc((px(x-7,y-6),px(x+9,y+4)),200,314,(183,247,231,123),width=1)
    for i,(x,y,w) in enumerate([(927,270,61),(965,259,55),(1006,251,47),(1043,258,51),
            (1081,266,64),(1109,286,51),(1115,308,45),(1102,323,53),(930,301,49),
            (936,326,57),(974,344,60),(1013,350,51),(1047,344,65),(1077,338,44)]):
        h=w*rand.uniform(.57,.78)
        shadow(land,x-2,y,w,14,79)
        add('basalt' if i%3==0 else 'stone',x-w/2,y-h,w,y,h)
        if i in [4,5,6,7,12,13]:
            d.arc((px(x-w*.65,y-h*.47),px(x+w*.66,y+5)),329,155,(222,251,238,183),2)
    for _ in range(27):
        u,v=rand.uniform(959,1084),rand.uniform(256,307)
        d.line((px(u,v),px(u+rand.uniform(1,9),v-1)),(227,255,244,rand.randrange(74,158)),rand.choice([1,2]))
    # Timber jetty and mooring. The boat, landing and their water contact are independent.
    draw=ImageDraw.Draw(land,'RGBA')
    # A translucent broken reflection follows the planks down towards the water.
    for j in range(70):
        y=566+j
        offset=round(6*sin(j*.55)+4*sin(j*.26))
        a=round(85*max(0,1-j/72)**.67)
        left=958+offset+rand.randrange(-7,3)
        right=1241+offset+rand.randrange(-6,5)
        draw.line([px(left,y),px(right,y)],(29,31,55,a),width=2)
    for x in [1005,1111,1217]:
        draw.ellipse((px(x-20,598),px(x+21,622)),outline=(216,246,238,172),width=2)
        for i in range(10):
            u=x+rand.uniform(-13,9)
            v=615+rand.uniform(-5,26)
            draw.line((px(u-7,v),px(u+rand.randint(5,12),v+1)),(10,43,82,85),rand.randint(1,4))
    add('dock',933,478,309)
    shadow(land,1219,463,148,26,64)
    draw.arc((px(1156,378),px(1312,474)),5,171,(220,247,237,189),3)
    draw.line((px(1105,538),px(1130,491),px(1156,428)),'#694b3d',3)
    add('boat',1152,386,161)
    # Only the elevated wall fades; the sill, deck and front steps stay registered.
    house_scale=.512
    for name,(piece,l,t) in house().items():
        if name=='wall':
            split=round(858-t-(366-322)/house_scale)
            base=piece.crop((0,split,piece.width,piece.height))
            pictures['porch']=atmosphere(base)
            add('porch',337+(l-648)*house_scale,366+(t+split-858)*house_scale,base.width*house_scale,322)
            piece=piece.crop((0,0,piece.width,split))
        pictures[name]=atmosphere(piece)
        add(name,337+(l-648)*house_scale,366+(t-858)*house_scale,piece.width*house_scale,
            {'wall':337,'roof':338,'logs':318,'ivy':336}[name])
    draw.polygon([px(118,160),px(483,224),px(462,325),px(429,350),px(368,350),
                  px(365,371),px(278,367),px(278,346),px(151,349),px(110,329)],(33,22,49,59))
    shadow(land,336,366,97,14,64)
    shadow(land,457,375,47,15,58)
    add('box',448,293,31,375)
    add('windowbox',185,329,89,380)
    shadow(land,225,376,96,13,54)
    # Blue house is recessed in a garden of herbs behind the gate.
    draw.polygon([px(586,158),px(829,150),px(820,272),px(597,274)],(37,31,48,75))
    add('cottage',586,60,230,269)
    add('gate',704,300,86,356)
    shadow(land,751,353,95,17,53)
    add('windowbox',607,253,82)
    rose(814,267,58,'rose')
    rose(574,304,66,'snow')
    rose(692,335,54,'snow')
    rose(790,347,42,'pink')
    shadow(land,183,660,297,59,72)
    add('stall',49,449,287,676)
    shadow(land,246,681,58,16,52)
    for x,y in [(117,343),(374,631),(853,320),(550,401)]:
        # Luminous pools and lamp housings are independent of the wall and paving.
        shadow(land,x,y,27,13,67)
        add('pool',x-51,y-67,102,y-1)
        add('beacon',x-15,y-46,31,y)
    for x,y,w,kind in [(30,524,176,'elm'),(41,739,155,'linden'),(119,831,165,'baytree'),
           (241,911,184,'elm'),(-59,376,188,'linden'),(12,828,152,'elm'),(134,116,147,'elm'),
           (-40,214,103,'baytree'),(395,911,145,'linden'),(676,954,179,'baytree'),(582,926,142,'elm')]:
        tree(x,y,w,kind)
    # A few more shrubs make the approach legible and screen the back of the shop.
    rose(113,697,77,'pink')
    rose(153,703,76,'leaf')
    rose(187,708,65,'rose')
    rose(325,536,67,'rose')
    rose(538,677,49,'leaf')
    rose(756,686,50,'pink')
    rose(725,684,48,'leaf')
    rose(665,687,62,'rose')
    return layers


def garden():
    images={name:atmosphere(painted(obj,name)) for name,obj in flora().items()}
    for key,col,sat,val in [('basalt','stone',.82,.84),('linden','elm',.89,.86),('baytree','elm',1.02,1.12),
                            ('leaf','rose',.92,.93),('pink','rose',1.06,1.04),('snow','rose',.93,1.1)]:
        im=images[col].copy()
        if col=='rose':
            a=np.array(im)
            r,g,b,_=a.astype(int).transpose(2,0,1)
            flowers=(r>g+18)&(b>g+1)
            if key=='snow':a[flowers,:3]=np.clip((r[flowers,None]*[1.12,1.08,.92]),0,255)
            if key=='leaf':a[flowers,:3]=np.clip((r[flowers,None]*[.53,.70,.26]),0,255)
            if key=='pink':a[flowers,:3]=np.clip((r[flowers,None]*[1,.6,.4]),0,255)
            im=Image.fromarray(a)
        im=ImageOps.mirror(im)
        images[key]=ImageEnhance.Brightness(ImageEnhance.Color(im).enhance(sat)).enhance(val)
    y,x=np.mgrid[-60:60,-60:60]
    pool=Image.new('RGBA',(120,120),'#ffdb66')
    pool.putalpha(Image.fromarray(np.uint8(140*np.maximum(0,1-np.sqrt(x*x+y*y)/60)**1.65)))
    images['pool']=pool
    land=make_ground()
    layers=bay(land,images)
    # Minor tone correction after colouring in the sunlight. Limit decoded art to what is on screen.
    for key,im in images.items():
        hi=max(l['width'] for l in layers if l['assetRef']==key)
        if im.width>hi*1.65:
            images[key]=im.resize((round(hi*1.65),round(im.height*hi*1.65/im.width)),R.LANCZOS)
    # Modular static terrain patches. Never use a design board as a backdrop.
    for j in range(0,land.height,600):
        for i in range(0,land.width,660):
            key=f'ground-{i//660}-{j//600}'
            patch=land.crop((i,j,min(i+660,land.width),min(j+600,land.height)))
            images[key]=patch
            layers.append(dict(assetRef=key,x=i/M-OX,y=j/M-OY,width=patch.width/M,height=patch.height/M,depth=-1000))
    return images,layers
