"""Shared R18/19/20 local art build. All dimensions are visual, not navigation."""
from random import Random
from PIL import Image, ImageOps
import numpy as np
from seaside import artbook
from terrain import OX,OY,bank,coast,ground,blend,to_img,dims,M
from garden import shadow


def terrain(art):
    # Evaluate one field across the entire viewport overscan, then cut it.
    # Reflect edge texels to avoid a hard repeating seam in non-tileable art.
    y,x=np.mgrid[:dims[1],:dims[0]].astype('f')/M
    x-=OX;y-=OY
    base,path,shore=ground(y,x,np.random.default_rng(181806))
    def tile(name,size):
        im=art[name].convert('RGB').resize((size,size),Image.Resampling.LANCZOS)
        a=np.asarray(im,dtype='f')
        return np.pad(a,((0,dims[1]-size),(0,dims[0]-size),(0,0)),mode='symmetric')
    sea=x-coast(y[:,0])[:,None]
    grass=tile('grass',426)
    grass-=np.clip((shore+13)/13,0,1)[:,:,None]*[38,40,11]
    path_mix=np.clip((2-path)/7,0,1)*np.clip((916-x)/109,0,1)
    # The mapped path is narrow. Put both reflected boundaries outside it
    # instead of mirroring a stone halfway across the plaza.
    left,top=round((OX+185)*M),round((OY+181)*M)
    paving=art['paving'].convert('RGB').resize((round(746*M),dims[1]-top),Image.Resampling.NEAREST)
    trail=np.pad(np.asarray(paving,dtype='f'),((top,0),(left,dims[0]-left-paving.width),(0,0)),mode='symmetric')
    trail-=np.clip((path+10)/10,0,1)[:,:,None]*[47,43,20]
    grass=blend(grass,trail,path_mix)
    water=tile('sea',440)
    water-=np.clip(sea/395,0,1)[:,:,None]*[48,65,42]
    sand=tile('sand',378)
    sand-=np.clip((sea+52)/38,0,1)[:,:,None]*[30,34,24]
    surf=blend(sand,water,(sea+10)/22)
    # Keep the water line and shaded bank of the registered coastal terrain.
    strength=np.clip((np.abs(sea)-6)/28,0,1)*np.clip((np.abs(shore)-2)/10,0,1)
    image=blend(grass,surf,(shore+2)/4)
    return to_img(blend(np.asarray(base,dtype='f'),image,.84*strength))


def scene():
    art,manifest=artbook()
    land=terrain(art)
    rng=Random(3206)
    layers=[];images={};inside=[];private={}
    def place(key,cx,foot,w,h=None,*,ref=None,depth=None,shade=True,room=False):
        image=art[key];ref=ref or key
        h=h or round(w*image.height/image.width)
        dest=private if room else images
        dest[ref]=image
        if shade and not room:shadow(land,cx-3,foot-2,w*.91,min(38,w*.21),81)
        layer=dict(assetRef=ref,x=round(cx-w/2),y=foot-h,width=w,height=h,depth=foot if depth is None else depth)
        if room:layer.update(kind='interior',room='den')
        (inside if room else layers).append(layer)

    # High canopy frames the map; the tree's foot, not its bitmap corner, sets depth.
    for x in range(-70,910,90):
        place(rng.choice(['elm','baytree','linden']),x,rng.randrange(75,138),rng.randrange(149,203))
    for x,y,w in [(25,187,192),(70,378,197),(11,523,169),(88,832,226),(82,721,149),
                   (211,905,183),(360,932,184),(479,946,175),(614,947,225),(698,918,190),
                   (497,157,168),(833,183,147),(551,282,127),(122,98,180)]:
        place(rng.choice(['elm','baytree','linden']),x,y,w)
    for x,y,w in [(66,340,90),(142,353,65),(82,540,60),(154,425,55),(298,560,82),
                   (464,377,58),(558,302,57),(581,302,52),(785,281,47),(818,312,55),
                   (160,683,64),(188,708,68),(536,690,63),(670,698,61),(715,691,55),
                   (565,621,49),(639,656,58),(826,373,52),(760,618,50),(130,379,51)]:
        place(rng.choice(['pink','rose','snow','leaf']),x,y,w)
    for x,y,count in [(15,219,2),(438,193,2),(665,350,1),(812,352,1),(70,560,3),
                      (514,711,3),(-66,754,2),(630,277,1)]:
        for i in range(count):place('fence',x+i*89,y,94,43)
    art['stone-left']=ImageOps.mirror(art['stone'])
    for start,end in [(-40,405),(595,900)]:
        y=start
        while y<end:
            w=rng.randrange(34,77)
            place(rng.choice(['stone','stone-left']),round(bank(np.asarray([y]))[0])+rng.randrange(-11,13),y,w,round(w*rng.uniform(.52,.84)))
            y+=rng.randrange(24,52)
    for x,y,w in [(923,171,42),(953,180,30),(882,376,42),(878,417,22),(905,580,36),
                  (828,687,60),(1143,134,54),(1207,246,79),(1025,716,42),(1331,680,63)]:
        place('stone',x,y,w,round(w*(.5 if x>1000 else .7)))
    for x,y in [(930,194),(918,361),(840,702),(941,470),(904,616)]:place('starfish',x,y,21)
    place(manifest['labAssets']['coast-pool'],936,446,150,85)
    place('dock',1088,603,308,132,shade=False,depth=455)
    place('boat',1230,460,153)
    # Keep the stair and the entire revealable exterior independent. No old
    # fascia, porch or ivy survives on top of the replacement cutaway.
    place('porch',336,373,92,39,depth=317)
    place('house',333,350,350,325,ref='roof',depth=337)
    place('box',465,377,34)
    place('windowbox',215,367,74)
    place('cottage',707,278,221,225)
    place('gate',747,357,80,56)
    place('stall',192,670,250,249)
    place('bench',220,432,96,54)
    place('tower',546,397,98,297)
    place('bulletin',665,603,95,88)
    place('board',575,590,74,67)
    for x,y in [(121,386),(377,634),(838,343),(746,587)]:place('beacon',x,y,29,51)
    # Both demos use these same sheets. Interiors stay in the separate, lazy bundle.
    place('study',301,331,297,282,ref='room',depth=150,room=True)
    place('shelf',401,225,73,98,room=True)
    place('desk',241,228,114,72,room=True)
    place('chair',249,250,43,56,room=True)
    place('lamp',208,178,25,46,depth=229,room=True)
    place('openbook',265,181,37,18,depth=229,room=True)
    for j in range(0,land.height,600):
        for i in range(0,land.width,660):
            key=f'ground-{i//660}-{j//600}'
            tile=land.crop((i,j,min(i+660,land.width),min(j+600,land.height)))
            images[key]=tile
            layers.append(dict(assetRef=key,x=i/M-OX,y=j/M-OY,width=tile.width/M,height=tile.height/M,depth=-1000))
    images['seashell']=art['seashell']
    return images,layers,private,inside
