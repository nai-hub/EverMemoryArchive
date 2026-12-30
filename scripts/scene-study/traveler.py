"""Build local 4-way walking cards from the approved standing art and NB3 turnaround."""
from PIL import Image, ImageOps, ImageDraw
from characters import ROOT, R, np
from math import sin, pi

RAW=ROOT/'tmp/pixel_chars/ema-traveler/raw'
OUT=ROOT/'examples/resident-lab/dist'


def cut(im,i):
    w,h=im.width//4,im.height//2
    x,y=i%4*w,i//4*h
    card=im.crop((x,y,x+w,y+h)).convert('RGBA')
    a=np.array(card)
    r,g,b,_=a.astype('i').transpose(2,0,1)
    # Chroma is assessed on both sides of the magenta key. A pink scarf or
    # red beret with a low blue component must not be keyed away.
    matte=np.minimum(r,b)-g
    a[matte>47]=0
    a[:,:,3]=np.minimum(255,np.maximum(0,255-6*(matte-13)))
    a[matte>47]=0
    card=Image.fromarray(a)
    box=card.getbbox()
    print(i,box)
    assert box and box[0]>0 and box[1]>0 and box[2]<w and box[3]<h
    cutout=card.crop(box)
    out=Image.new('RGBA',(192,192))
    c=cutout.resize((round(159*cutout.width/cutout.height),159),R.LANCZOS)
    out.alpha_composite(c,((192-c.width)//2,180-c.height))
    return out


def gait(pose,frame,side):
    # Preserve the face and hair. Move the boot sprites at opposite phases,
    # under the hem; use toe lift on the returning leg only.
    a=np.array(pose)
    wave=sin(frame*pi/4)
    out=Image.new('RGBA',pose.size)
    if side:
        mask=a.copy();mask[:149]=0
        base=Image.fromarray(mask).crop(Image.fromarray(mask).getbbox())
        leg=base.resize((max(9,round(base.width*.66)),base.height),R.LANCZOS)
        for s in (-1,1):
            boot=leg.transform(leg.size,Image.Transform.AFFINE,(1,0,0,0,1,0))
            out.alpha_composite(boot,(96-leg.width//2+round(11*s*wave),149-round(max(0,s*sin((frame+2)*pi/4))*5)))
    else:
        for s in (-1,1):
            mask=a.copy();mask[:148]=0
            if s==-1:mask[:,96:]=0
            else:mask[:,:96]=0
            out.alpha_composite(Image.fromarray(mask),(0,-round(max(0,s*wave)*7)))
    a[154:]=0
    out.alpha_composite(Image.fromarray(a),(0,-round(2*wave**2)))
    return out


def maple(source, name):
    # Rust wool with a deep green cap. Preserve skin, hair, ink and alpha.
    a=np.array(source.convert('RGBA'))
    r,g,b,_=a.astype('i').transpose(2,0,1)
    y=np.indices(g.shape)[0]%192
    coat=(y>=99)&(r>g+12)&(g>b+20)&(r>112)
    hat=(y<70)&(r>g*1.55)&(r>b*1.35)
    a[coat,1]=(g[coat]*.61).astype('uint8')
    a[hat,:3]=np.stack([r[hat]*.26,r[hat]*.66,r[hat]*.54],axis=1).astype('uint8')
    Image.fromarray(a).save(ROOT/'examples/mods/autumn-traveler/assets/characters'/name,optimize=True)


def main():
    OUT.mkdir(exist_ok=True,parents=True)
    views=Image.open(RAW/'views/t2i-4ff94a4c.jpg');steps=Image.open(RAW/'S/t2i-dcfa69a2.jpg')
    for i,name in enumerate(['traveler','sage','star','tide']):
        side,back=cut(views,i),cut(views,4+i)
        # Each row contains four frames. Limit page size to 768 by 768.
        atlas=Image.new('RGBA',(768,768))
        for j,v in enumerate([side,back,ImageOps.mirror(side)]):
            for k in range(4):atlas.paste(gait(v,k*2,j!=1),(192*k,192*j))
        if not i:
            for k in range(4):atlas.paste(cut(steps,k*2),(192*k,576))
        atlas.save(OUT/(name+'-directions.png'),optimize=True)
    maple(Image.open(OUT.parent/'traveler.png'),'maple.png')
    maple(Image.open(OUT/'traveler-directions.png'),'maple-walk.png')
    chime=Image.new('RGBA',(64,104));d=ImageDraw.Draw(chime)
    ink='#623c48';gold='#f7c66a'
    d.line([(6,27),(32,2),(57,27)],ink,4);d.rounded_rectangle((2,23,61,30),3,gold,ink,2)
    for i in range(3):
        x,y=12+20*i,62+(i%2)*17
        d.line((x,30,x,y),ink,2);d.ellipse((x-4,39,x+4,47),'#68e3ce',ink,2)
        d.pieslice((x-10,y-7,x+10,y+22),195,345,'#fff0c8',ink,2)
        d.line((x,y-5,x,y+6),'#ca8c73',2);d.ellipse((x-4,y+8,x+4,y+15),gold,ink,2)
    chime.save(OUT/'windchime.png')


if __name__=='__main__':main()
