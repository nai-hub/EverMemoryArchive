"""Make the local calibration garden from brushwork, a field study and individual paving stones.

The coordinates below are art units of the camera study. They do not define game geometry.
"""
from math import cos, sin, pi
from random import Random
from PIL import Image, ImageDraw, ImageFilter, ImageEnhance, ImageOps
import numpy as np
from characters import RAW, ROOT

R = Image.Resampling
W, H = 1584, 960
OX, OY = 112, 95
M = 1.25
dims = round(W*M), round(H*M)


def px(x,y):
    return (round((x+OX)*M),round((y+OY)*M))


def curve(u, points):
    """Cubic Hermite interpolation through the sketched centre line."""
    t,v=np.array(points,dtype='f').T
    i=np.clip(np.searchsorted(t,u,side='right')-1,0,len(t)-2)
    s=t[i+1]-t[i]
    f=np.clip((u-t[i])/s,0.,1.)
    m=np.gradient(v,t)
    return (v[i]+(v[i+1]-v[i])*(3-2*f)*f**2 +
            s*f*(1-f)*(m[i]*(1-f)-m[i+1]*f))


def noise(rng,w,h):
    a = rng.uniform(-1,1,(h,w)).astype('f')
    return np.asarray(Image.fromarray(a).resize(dims,R.BICUBIC))


def blend(dst,src,f):
    f=np.clip(f,0,1)[:,:,None]
    return dst*(1-f)+f*src


def to_img(a):
    return Image.fromarray(np.uint8(a.clip(0,255)))


def coast(d):
    waterline = [(-95,1010),(20,966),(101,1012),(180,975),(244,1011),(340,1066),
                 (394,1044),(454,1046),(536,1003),(619,955),(678,931),(770,912),(880,966)]
    return curve(d,waterline)


def bank(d):
    front=[(-95,909),(34,885),(128,858),(192,889),(280,905),(355,854),(407,828),
           (462,826),(514,817),(575,836),(629,802),(703,758),(770,704),(880,662)]
    return curve(d,front)


def ground(y,x,rng):
    # Soft colour underneath short pixel clusters. Use only the grass part of the field study.
    a=noise(rng,20,14)
    b=noise(rng,62,55)
    c=noise(rng,204,137)
    d=noise(rng,417,272)
    e=noise(rng,1020,695)
    grain=noise(rng,*dims)
    light=np.round(a*8+b*3+c*2+d*2)*1.7+e*3+grain*1.6
    shade=np.clip((95-y)/220,0,1)+np.clip((114-x)/280,0,1)*.52
    lawn=(np.array([162,171,83])+light[:,:,None]*[.83,.9,.6]-shade[:,:,None]*[63,48,9])
    lawn+=((np.sin(x*.012)+np.cos(y*.042))*2.85)[:,:,None]*[1,.8,.38]
    across= x-coast(y[:,0])[:,None]+b*6+c*2.4+e*1.7
    land=x-bank(y[:,0])[:,None]+5*b+5*c+3*d+2*e
    sand=np.array([246,217,165])+light[:,:,None]*[.53,.53,.5]
    sand=blend(sand,sand-[27,35,32],(across+61+a*9+b*6+d*1.5)*.5)
    sand=blend(sand,sand+[9,19,27],(across+17+c*5)*.2)
    sea=np.empty_like(lawn)
    water=np.array([[0,199,201,171],[35,150,195,176],[85,87,182,174],
                    [180,46,154,172],[312,35,118,155],[560,33,89,143]])
    depth=across+41*a+18*b+6*c+np.cos(y*.07+x*.02)*8
    for ch in range(3):
        sea[:,:,ch]=np.interp(depth,water[:,0],water[:,ch+1])
    ripple=noise(rng,45,166)
    sea+=(6*np.round(a*1.35+b*.63+ripple*.9+d*.1)+2*d+1.4*grain)[:,:,None]*[.8,1,.83]
    sea+=np.clip((ripple+c*.26-.61)*5,0,1)[:,:,None]*[5,7,6]
    sea=blend(sea,sea-[23,25,9],np.clip((253-y)*.0036,0,.92))
    beach=blend(sand,sea,(across+16)/37)
    # Underwater caustics break into irregular scallops around the high tide line.
    foam=np.abs(across+c*2+d*1.6+e)
    foam2=np.abs(across-32-6*b-12*a-2*d)
    surf=np.clip((6-foam)*.52,0,1)*.91+np.exp(-foam/17)*.27
    surf+=np.clip((2.6-foam2)*.82,0,1)*np.clip((b+.6)*1.2,.1,.8)
    beach=blend(beach,[245,247,230],surf)
    coastrock=np.clip((np.abs(y-473)-77)/29,0,1)
    cliff_depth=np.clip((np.abs(y-471)-83)*.91,0,44)+7*c+6*b
    exposed=land-cliff_depth
    cliff=np.array([176,132,89])+light[:,:,None]*[1.2,1,.8]
    rock=8*np.sin(y*.13+x*.08)+7*np.cos(y*.24+x*.048)+7*c
    cliff+=(np.round(rock/5)*5)[:,:,None]
    cliff=blend(cliff,cliff-[23,18,12],.45+.5*np.cos((x*.07+y*.043)))
    rock_image=blend(beach,cliff,(1.5-exposed)*.48)
    beach=blend(beach,rock_image,coastrock.astype('f'))
    beach=blend(beach,beach-[11,7,5],np.clip(.8-(exposed/17),0,1)*coastrock)
    edge=np.clip((land+14)/13,0,1)
    lawn=blend(lawn,lawn-[31,29,10],edge)
    scene=blend(lawn,beach,(land+1)*.63)
    # Branches are separate hand-drawn curves. Smooth their joins before eroding the shoulders.
    paths=[
      (np.abs(y-curve(x[0],[(315,374),(343,393),(400,440),(532,475),(690,468),(820,488),
        (973,519),(1038,530)])[None,:])-np.interp(x,[300,395,570,768,892,1020],[44,50,75,68,46,29]), 309-x,x-1000),
      (np.abs(x-curve(y[:,0],[(320,333),(365,331),(423,371),(463,421)])[:,None])-52,330-y,y-461),
      (np.abs(x-curve(y[:,0],[(244,751),(314,749),(390,714),(484,668)])[:,None])
       -np.interp(y,[241,328,390,488],[47,46,52,68]),248-y,y-484),
      (np.abs(x-curve(y[:,0],[(438,557),(520,529),(595,462),(669,448),(758,478),(870,442)])[:,None])-63,449-y,y-890),
      (np.abs(y-curve(x[0],[(215,709),(305,701),(392,673),(485,663)])[None,:])-32,203-x,x-465)]
    path=np.full_like(y,1e3)
    for da,db,dc in paths:
        dist=np.maximum.reduce((da,db,dc)).astype('f')
        path=np.minimum(path,dist)-np.maximum(0,43-np.abs(path-dist))**2/172
    rough=path+9*b+c*5+d*3.3+e*2.5
    dirt=np.array([228,191,138])+light[:,:,None]*[.77,.81,.7]
    dirt+=np.clip((x-769)/110,0,1)[:,:,None]*[19,23,22]
    dirt=blend(dirt,dirt-[31,26,14],(rough+13)/16)
    scene=blend(scene,dirt,np.clip((1-rough)*.52,0,1)*np.clip((930-x)/125,0,1))
    return to_img(scene), rough,land


def rocks(scene,rand):
    # Small facets painted as separate boulders set down the break in the lawn.
    d=ImageDraw.Draw(scene,'RGBA')
    for ymin,ymax in [(-100,393),(563,872)]:
        y=ymin
        while y<ymax:
            x=float(bank(np.array([y]))[0])
            k=min(1,(abs(y-471)-58)/55)
            dy=rand.randint(19,35)
            w=rand.uniform(31,53)*k
            cy=y+dy*.2
            if y>563: x-=4
            coat=rand.randint(-18,12)
            def facet(poly,colour,outline=None):
                d.polygon([px(x+u*w,cy+v*dy) for u,v in poly],
                    tuple(c+coat for c in colour),outline,width=round(M*1.8))
            facet([(.02,-.4),(.25,-.74),(.64,-.51),(.92,.05),(1.09,.93),(.94,1.36),
                   (.43,1.6),(.17,.75),(.04,.29)],(138,99,71),(97,69,60))
            facet([(.15,-.35),(.34,-.66),(.61,-.42),(.86,.1),(.9,.84),(.51,1.04),(.25,.3)],(173,128,86))
            facet([(.3,-.27),(.51,-.39),(.71,-.1),(.71,.31),(.57,.62),(.37,.26)],(195,151,99))
            facet([(.95,.57),(1.05,.93),(.92,1.29),(.55,1.44),(.73,1)],(112,82,69))
            for _ in range(12):
                ax=rand.uniform(-5,5)
                ay=rand.uniform(-12,dy-2)
                d.polygon([px(x-9,cy+ay-6),px(x+ax+8,cy+ay+4),px(x+5,cy+ay+2),
                          px(x+ax+6,cy+ay+11),px(x-7,cy+ay+4)],rand.choice(['#a5ab56','#9ca254','#939a4d']))
            y+=dy

def pebbles(scene, path, land, rand):
    draw=ImageDraw.Draw(scene,'RGBA')
    def ell(x,y,w,h,col):
        draw.ellipse((px(x-w,y-h),px(x+w,y+h)),fill=col)
    for _ in range(7200):
        x=rand.uniform(-105,1464)
        y=rand.uniform(-90,858)
        i,j=px(x,y)
        grass=land[j,i]<0 and path[j,i]>1
        shore=x-float(coast(np.array([y]))[0])
        if shore>12:
            if not rand.randrange(9):
                w=rand.uniform(1.5,10)
                draw.line((px(x-w,y),px(x,y-.7),px(x+rand.uniform(1,5),y)),(179,247,250,rand.randint(35,111)),1)
            continue
        if grass:
            if rand.random()<.24:
                tilt=rand.uniform(-3,3)
                h=rand.uniform(2,6)
                for k in [-1,0,1]:
                    draw.line((px(x+k*2,y),px(x+k*4+tilt,y-h+abs(k)*2)),
                              rand.choice(['#73904790','#dee68281','#77883589','#87984088']),rand.randint(1,2))
            else: ell(x,y,rand.uniform(.5,2),rand.uniform(.4,1.3),rand.choice(['#eee78855','#768e4555']))
        else:
            u=rand.random()**3*3+.5
            ell(x,y,u,u*.5,rand.choice(['#98663d43','#ffeed375','#c38a563d','#fff0cf35']))
    # Grass shoulder clusters break up the brush edge.
    for j in range(12,dims[1]-8,3):
        for i in np.nonzero((np.abs(path[j])<2.5)&(land[j]<-3))[0][::5]:
            x,y=i/M-OX,j/M-OY
            for k in [-1,0,1]:
                h=rand.uniform(3,8)
                col=rand.choice(['#839549','#a2b153','#bbbc61','#91a04c'])
                draw.polygon((px(x+k-1,y),px(x+4*k,y-h),px(x+k+2,y)),col)


def foam(scene,rand):
    draw=ImageDraw.Draw(scene,'RGBA')
    for i in range(51):
        y=rand.uniform(-100,870)
        t=rand.uniform(9,39)
        d=rand.uniform(22,88)
        n=round(d)
        pts=np.linspace(y,y+d,n)
        origin=coast(pts)
        for side in [1,-1]:
            nodes=[]
            for j,(sx,sy) in enumerate(zip(origin,pts)):
                dt=sin(j/n*pi)
                x=sx+3+t*dt+dt*side*rand.uniform(4,10)+rand.uniform(-1.6,1.6)
                if j%3==0:nodes.append(px(x,sy))
            draw.line(nodes, (235,255,249,rand.randint(74,167)),width=rand.choice([1,2]))
    for _ in range(520):
        y=rand.uniform(-90,865)
        x=float(coast(np.asarray([y]))[0])+rand.uniform(-7,53)
        draw.line((px(x,y),px(x+rand.randint(1,3),y)),(234,247,239,rand.randint(90,210)),width=rand.randint(1,2))


def stones(scene,rand):
    # Individual samples of the owner's paving study. Small variations in scale and shade.
    shapes=[(131,19,217,69),(155,62,281,144),(210,140,312,211),(356,121,465,201),
            (361,49,465,123),(446,72,572,145),(249,287,363,346),(415,448,548,516),
            (122,268,201,315),(440,456,539,532),(161,155,214,193),(330,153,380,195)]
    atlas=Image.open(RAW/'ground.jpg').convert('RGB')
    pieces=[]
    for l,t,r,b in shapes:
        im=atlas.crop((300+l,t,300+r,b))
        rgb=np.array(im,dtype='f')
        c=rgb[:,:,0]-rgb[:,:,2]
        mask=Image.fromarray(np.uint8(np.clip((77-c)*16,0,255)))
        # Keep the connected centre stone. Adjacent stones sometimes cross the crop.
        label=mask.point(lambda v: 255 if v>=150 else 0)
        ImageDraw.floodfill(label,(im.width//2,im.height//2),127)
        mask=label.point(lambda v: 255 if v==127 else 0)
        mask=mask.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(.9))
        im.putalpha(mask)
        p=im.crop(im.getbbox())
        if p.width >= 40 and p.height >= 22 and p.width < r-l and p.height < b-t: pieces.append(p)
    used=[]
    def place(x,y,w):
        if abs(y-470)>45 and ((x<300 and y<660) or x>805):return
        if any(((x-ox)**2+((y-oy)*1.72)**2)**.5 < (u+w)*.517 for ox,oy,u in used):return
        im=rand.choice(pieces)
        if rand.randrange(2):im=ImageOps.mirror(im)
        h=w*rand.uniform(.48,.65)
        im=im.resize((round(w*M),round(h*M)),R.LANCZOS)
        im=ImageEnhance.Brightness(im).enhance(rand.uniform(.92,1.05))
        im=im.rotate(rand.uniform(-9,9),R.BICUBIC,expand=True)
        x0,y0=px(x,y)
        scene.paste(im,(x0-im.width//2,y0-im.height//2),im)
        used.append((x,y,w))
    # Define the stride of the pavers along each branch and fill smaller gaps last.
    runs=[([(329,379),(375,420),(432,446),(553,478),(699,470),(828,492),(963,522)],40,4),
          ([(755,272),(752,326),(727,379),(669,462)],34,3),
          ([(565,479),(528,526),(462,594),(448,664),(475,757),(445,867)],40,4),
          ([(224,706),(311,697),(392,676),(452,665)],19,2)]
    for x,y,w in [(315,378,29),(350,381,37),(330,401,38),(754,275,39),
                   (739,296,25),(772,302,29),(723,313,21),(753,319,34)]:
        place(x,y,w)
    for passno in [0,1,2]:
        for pts,spread,rows in runs:
            for (ax,ay),(bx,by) in zip(pts,pts[1:]):
                length=np.hypot(bx-ax,by-ay)
                density=np.hypot(bx-ax,(by-ay)*1.73)
                count=round(density/(34 if not passno else 8))
                for i in range(count):
                    for j in range(rows):
                        k=(i+rand.uniform(.05,.95))/count
                        offset=spread*((j+rand.uniform(-.26,.26))/(rows-1)*2-1)
                        x=ax+(bx-ax)*k-(by-ay)/length*offset*.81
                        y=ay+(by-ay)*k+(bx-ax)/length*offset*.66
                        w=rand.uniform(35,52) if passno==0 else rand.uniform(22,35) if passno==1 else rand.uniform(11,22)
                        if 292<x<390 and y<364:continue
                        if passno==2 and rand.random()<.75:continue
                        if x>813:w*=.8
                        place(x,y,w)


def make_ground():
    rand=Random(181806)
    rng=np.random.default_rng(181806)
    y,x=np.mgrid[:dims[1],:dims[0]].astype('f')/M
    x-=OX
    y-=OY
    scene,path,land=ground(y,x,rng)
    rocks(scene,rand)
    pebbles(scene,path,land,rand)
    foam(scene,rand)
    stones(scene,rand)
    return scene


if __name__=='__main__':
    make_ground().save(ROOT / 'tmp/terrain.png')
