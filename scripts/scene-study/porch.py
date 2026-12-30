"""Local costume articulation and a book prop. No world coordinates in character frames."""
from PIL import Image, ImageDraw, ImageOps
from characters import source, limbs, pose, SCALE, BOB, SWING, point, polygon, blank, resample, R


def reading(standing):
    # Fold the lower skirt over the knees, keeping the shoes on the floor.
    im = blank()
    y1,y2 = point(0,193)[1],point(0,282)[1]
    offset=43*SCALE
    im.paste(standing.crop((0,0,im.width,y1)), (0,offset))
    im.paste(standing.crop((0,y1,im.width,y2)).resize((im.width,y2-y1-offset),R.LANCZOS),(0,y1+offset))
    im.paste(standing.crop((0,y2,im.width,im.height)),(0,y2))
    d=ImageDraw.Draw(im)
    # The hem spreads across the seat. Two knees break the straight standing silhouette.
    d.polygon(polygon([(-48,234),(-64,248),(-68,267),(-54,275),(-16,279),(4,274),
                       (22,280),(59,277),(66,268),(59,249),(46,236)]),'#9bbc87','#463742',width=6)
    for sign in (-1,1):
        def line(pts,colour,width=2):
            d.line(polygon([(x*sign,y) for x,y in pts]),colour,width*SCALE)
        def patch(pts,colour):
            d.polygon(polygon([(x*sign,y) for x,y in pts]),colour,'#522e3d',width=2*SCALE)
        patch([(1,237),(19,229),(49,234),(60,252),(65,265),(33,269),(7,265)],'#c0d699')
        line([(5,260),(32,265),(62,261)],'#ffefbb',3)
        line([(27,235),(40,242),(44,259)],'#98b27a',4)
        line([(24,237),(33,245),(37,256)],'#dce5b5',4)
        patch([(0,193),(51,181),(48,226),(0,240)],'#87382e')
        patch([(0,191),(14,184),(46,178),(43,186),(0,197)],'#ffe8b1')
        line([(5,204),(41,195),(40,219),(6,231)],'#e79352')
        line([(21,208),(24,204),(28,208),(24,213),(21,208)],'#ffe8b1')
        patch([(57,224),(53,210),(47,206),(40,210),(40,218),(47,227)],'#ffccaa')
        line([(44,214),(49,212)],'#fff0d6')
    return im


def northward(im,n):
    # Rear silhouette covers the face completely. Preserve the crown and each heel contact.
    d=ImageDraw.Draw(im)
    x=(0,-2,-3,-2,0,2,3,2)[n]
    def path(pts): return polygon([(a+x,b+BOB[n]) for a,b in pts])
    d.polygon(path([(-65,67),(-62,45),(-49,26),(-27,13),(19,12),(44,22),(60,42),
                    (66,73),(61,147),(69,190),(60,183),(51,213),(45,204),(22,218),
                    (-8,222),(-36,216),(-54,199),(-62,207),(-60,174),(-68,184)]),
              '#252239','#161322',width=2*SCALE)
    for i in range(-5,6):
        tip=219-abs(i)**2+int(SWING[n]*3)
        u=i*11
        lock=[(u*.53,21+abs(i)),(u,50),(u+6,117),(u+11,tip-6),(u,tip),(u-5,128),(u-6,64)]
        d.polygon(path(lock),['#302b45','#25253d','#29263c'][i%3])
        d.line(path([(u,53),(u+1,60-abs(i)),(u+2,57)]),'#534864',width=5*SCALE)
        d.line(path([(u+3,75),(u+6,143),(u+4,tip-14)]),'#423751',width=SCALE)
    return im


def sidestep(im,n):
    # Three-quarter foreshortening. Offset the stride relative to the hip rather than the head.
    out=blank()
    for top,bottom,delta,scale in [(-16,137,6,.93),(137,270,0,.84),(270,334,-13*SWING[n],.87)]:
        a,b=point(0,top)[1],point(0,bottom)[1]
        width=round(im.width*scale)
        band=im.crop((0,a,im.width,b)).resize((width,b-a),R.LANCZOS)
        out.paste(band,((im.width-width)//2+round(delta*SCALE),a))
    return out


def actions():
    original=source('sage')
    parts=limbs(original,'sage')
    for kind,transform in [('back',northward),('across',sidestep)]:
        sheet=Image.new('RGBA',(768,384))
        for n in range(8):
            frame=transform(pose(parts,'sage',n),n)
            sheet.paste(resample(frame,192),(n%4*192,n//4*192))
        yield kind,sheet
        if kind=='across':
            left=Image.new('RGBA',sheet.size)
            for i in range(0,768,192):
                left.paste(ImageOps.mirror(sheet.crop((i,0,i+192,384))),(i,0))
            yield 'return',left
    yield 'read',resample(reading(original),192)


def furnishings():
    from interior import interior
    images={}
    layers=[]
    for name,piece in interior().items():
        left,top,right,bottom=piece.getchannel('A').getbbox()
        art=piece.crop((left,top,right,bottom))
        w,h=art.width/3,art.height/3
        images[name]=art.resize((round(w*2),round(h*2)),R.LANCZOS)
        layers.append(dict(assetRef=name,kind='interior',room='den',x=154+left/3,y=40+top/3,
                           width=w,height=h,depth={'room':150,'desk':224,'lamp':225,'chair':248,'trim':323}[name]))
    return images,layers
