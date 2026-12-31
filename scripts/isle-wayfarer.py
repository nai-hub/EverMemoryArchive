"""The Tidewatch wayfarer. Run with Blender from a blank file after rasterizing face.svg.
Coordinates here are millimetres, with the viewer on the negative Y axis.
All strands, panels and trim have their own swatches, separate from the face UVs.
"""
from math import sin, cos, pi, tau, sqrt, exp, atan2
from pathlib import Path
from functools import lru_cache
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import bpy
import numpy as np

OUT = Path(__file__).resolve().parents[1] / 'dist/isle-spring'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
scene.view_settings.view_transform = 'Standard'
scene.unit_settings.scale_length = .001
image = bpy.data.images.load(str(OUT / 'face.png'))
image.pack()
image.filepath = '//face.png'
parts = ['Coat', 'Head', 'Boot.L', 'Boot.R', 'Sleeve.L', 'Sleeve.R', 'Cape', 'Fringe']
collections = []
for name in parts:
    section = bpy.data.collections.new(name)
    scene.collection.children.link(section)
    collections.append(section)


def material(name, painted):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    ink = tree.nodes.new('ShaderNodeEmission')
    out = tree.nodes.new('ShaderNodeOutputMaterial')
    node = tree.nodes.new('ShaderNodeTexImage' if painted else 'ShaderNodeVertexColor')
    if painted:
        node.image = image
    else:
        node.layer_name = 'Pigment'
    node.location.x, out.location.x = -380, 300
    if painted:
        pigment = tree.nodes.new('ShaderNodeVertexColor')
        pigment.layer_name = 'Pigment'; pigment.location = (-380,-340)
        product = tree.nodes.new('ShaderNodeMixRGB'); product.location = (-115,100)
        product.blend_type = 'MULTIPLY'; product.inputs[0].default_value = 1
        tree.links.new(node.outputs['Color'],product.inputs[1])
        tree.links.new(pigment.outputs['Color'],product.inputs[2])
        tree.links.new(product.outputs[0],ink.inputs['Color'])
    else:
        tree.links.new(node.outputs['Color'], ink.inputs['Color'])
    tree.links.new(ink.outputs[0], out.inputs['Surface'])
    return mat


pigment = material('Gouache', False)
portrait = material('Painted face', True)
section = 0
white = (.034, .034)
light = Vector((-.52, -.5, .76)).normalized()


@lru_cache(None)
def color(c):
    return Vector(tuple(int(c[i:i+2], 16)/255 for i in (0, 2, 4)))


def mix(a, b, t):
    return color(a).lerp(color(b), max(0, min(1, t)))


def mesh(name, points, faces, shades, uv=None):
    m = bpy.data.meshes.new(name)
    m.from_pydata(points, [], faces)
    m.update()
    obj = bpy.data.objects.new(name, m)
    collections[section].objects.link(obj)
    m.materials.append(portrait if uv is not None else pigment)
    if uv is not None:
        tile = m.uv_layers.new(name='Portrait')
        for loop in m.loops:
            u, v = uv[loop.vertex_index]
            tile.data[loop.index].uv = u, 1-v
    colors = m.color_attributes.new(name='Pigment', type='BYTE_COLOR', domain='POINT')
    table = np.ones((len(points), 4), dtype='f')
    table[:, :3] = np.clip(np.array(shades), 0, 1)
    colors.data.foreach_set('color_srgb', table.ravel())
    m.polygons.foreach_set('use_smooth', np.ones(len(faces), dtype=bool))
    return obj


def grid(name, rings, closed=True, reverse=False, painted=False):
    pts, faces, shades, tex = [], [], [], []
    stride = len(rings[0])
    for i, row in enumerate(rings):
        for j, vertex in enumerate(row):
            pts.append(vertex[0]); shades.append(vertex[1])
            if painted:
                tex.append(vertex[2])
            if i and (j or closed):
                b = i*stride+j
                a = i*stride+(j-1) % stride
                face = (a-stride, b-stride, b, a)
                faces.append(face[::-1] if reverse else face)
    mesh(name, pts, faces, shades, tex if painted else None)


def cat(knots, segments):
    # Centred cubic handles give adjacent sections a continuous tangent.
    k = np.array(knots, dtype=float)
    for i in range(len(k)-1):
        a, b, c, d = k[max(0,i-1)], k[i], k[i+1], k[min(i+2,len(k)-1)]
        for j in range(segments):
            t = j/segments
            yield b + .5*t*((c-a)+t*((2*a-5*b+4*c-d)+t*(3*(b-c)+d-a)))
    yield k[-1]


def tone(c, n, ao=1):
    x = n.dot(light)
    f = .76 + .15*max(0, min(1, 1.8*x+.74)) + .12*max(0, x)
    return color(c)*f*ao + Vector((.055, .021, .029))*(1-x)


def oval(name, p, r, c, n=12, h=8, lean=0):
    rows = []
    for i in range(h+1):
        a = (i/h-.5)*3.14
        row = []
        for j in range(n):
            b = tau*j/n
            q = Vector((sin(b)*cos(a), -cos(b)*cos(a), sin(a)))
            x, y, z = (v*s for v,s in zip(q,r))
            row.append(((p[0]+x*cos(lean)+z*sin(lean), p[1]+y, p[2]+z*cos(lean)-x*sin(lean)), tone(c,q)))
        rows.append(row)
    grid(name, rows)


def line(name, knots, c, radius=2, detail=3, sides=7, axis=(0,-1,0)):
    values = list(cat([(*v,radius) if len(v)==3 else v for v in knots], detail))
    rows = []
    for i, v in enumerate(values):
        prev = values[max(0,i-1)][:3]; nex = values[min(i+1,len(values)-1)][:3]
        t = Vector(nex-prev).normalized()
        face = Vector(axis) if abs(t.dot(Vector(axis))) < .97 else Vector((1,0,0))
        w = t.cross(face).normalized(); up = w.cross(t)
        row = []
        for j in range(sides):
            a = tau*j/sides
            normal = w*cos(a)+up*sin(a)
            point = Vector(v[:3])+w*(cos(a)*max(.1,v[3]))+up*(sin(a)*max(.1,v[-1]))
            row.append((point,tone(c,normal)))
        rows.append(row)
    grid(name,rows,reverse=True)


def lathe(name, profile, base, n=28, folds=0):
    # Rings are z, horizontal radius, depth, centre x and y, optional pigment.
    rows = []
    for i, (z, w, d, x, y, *custom) in enumerate(profile):
        row=[]
        for j in range(n):
            a = tau*j/n
            f = 1 + folds*(.42*cos(7*a)+.58*sin(9*a))
            normal = Vector((sin(a),-cos(a),.14)).normalized()
            shade = tone(custom[0] if custom else base,normal,1-(1-f)*1.96)
            row.append(((x+w*f*sin(a),y-d*f*cos(a),z),shade))
        rows.append(row)
    grid(name,rows)


def loop(name, x, y, z, w, d, c, r=2, slope=0):
    line(name, [(x+w*sin(a), y-d*cos(a), z+slope*cos(a)) for a in [j*tau/24 for j in range(25)]], c, r, 1,6, (0,0,1))


# A broad cheek plane, full ears and a small jaw. All facial marks are painted on this curved mesh.
section=1
face = []
contours=[(491,1,1,-82),(497,60,59,-66),(512,116,119,-46),(548,175,160,-29),
          (590,210,188,-11),(654,221,199,0),(731,222,193,6),(795,199,174,10),
          (847,143,131,14),(891,64,55,14),(896,1,1,13)]
for z, w, d, cy in cat(contours,4):
    row=[]
    for j in range(64):
        a=tau*j/64
        x=w*sin(a); y=cy-d*cos(a)
        if cos(a)>0:
            y-=11*sin(a)**2*cos(a)**.5
            y-=5.6*exp(-((z-590)/23)**2-(x/18)**2)
            y-=7.1*exp(-((z-579)/37)**2-((abs(x)-127)/42)**2)
            y+=3.5*exp(-((z-641)/27)**2-((abs(x)-92)/50)**2)
        edge = max(0,min(1,(abs(x)-124)/92))**2
        chin = max(0,min(1,(527-z)/36))
        fringe = max(0,min(1,(z-663+12*sin(a*11))/55))
        toneface = Vector((1,1,1)) - Vector((.07,.22,.19))*edge - Vector((.01,.14,.135))*chin - Vector((.07,.24,.26))*fringe
        row.append(((x,y,z),toneface,(.5+x/472,min(.995,max(.1,(879-z)/428)))))
    face.append(row)
grid('Porcelain · jade eyes',face,painted=True)
for s in (-1,1):
    oval('Ear',(s*211,-25,601),(32,21,38),'ffd2b0')
    oval('Ear hollow',(s*222,-43,603),(14,8,21),'dd8d7a')
    line('Ear rim',[(s*211,-51,597),(s*224,-51,613),(s*230,-46,600)],'fff1d4',3)
    oval('Brass ear stud',(s*219,-46,577),(6,5,6),'ffbd52',8,6)

# Rounded chestnut bob, tapered into loose tufts. A narrow picked-out edge and
# broken bands of apricot highlights follow each lock over its curved surface.
HAIR = ('452036','783444','ad5032','d37943','f9bb73')
rows=[]
for i in range(22):
    row=[]
    for j in range(64):
        a=tau*j/64
        stop=1.25+1.21*(1-max(0,cos(a)))
        t=stop*(1-.998*i/21)
        p=(249*sin(a)*sin(t),10-231*cos(a)*sin(t),727+230*cos(t))
        row.append((p,mix('5a2937','ae563c',.2+.6*i/21-.2*sin(a))))
    rows.append(row)
grid('Hair · undercut',rows)


def lock(name, knots, axis, seed, back=False, glint=True):
    values=list(cat(knots,6 if section==7 else 5))
    rows=[]
    pickup=[]
    for i,k in enumerate(values):
        t=i/(len(values)-1)
        center=Vector(k[:3]); tangent=Vector(values[min(i+1,len(values)-1)][:3]-values[max(0,i-1)][:3]).normalized()
        width=tangent.cross(Vector(axis)).normalized(); normal=width.cross(tangent)
        row=[]
        # Keep tips slender even as the centreline turns. Give the locks a convex front
        # and a broad, dark underside so that the overlaps have an illustrated edge.
        w=max(.36,k[3])*(1-.28*t**4); d=max(.34,k[4])
        for j in range(18):
            a=tau*j/18
            u=sin(a); f=cos(a)
            p=center+width*(u*w)+normal*(f*d)
            v=exp(-((p.z-825)/154)**2)
            amount=.56*max(0,f)**.66+.38*v+.045*sin(seed*5.7)-.084*back-.08*u-.19*t**8-.15*exp(-((p.z-945)/47)**2)
            shade=mix(HAIR[0],HAIR[2],amount/.57) if amount<.57 else mix(HAIR[2],HAIR[3],(amount-.57)*2.5)
            if glint and f>.05:
                crest=818+sin(.05*p.x+seed)*8+7*cos(u*4+seed)+9*u
                delta=p.z-crest
                luster=max(0,1-(abs(delta)/(13+8*cos(5*u+seed)))**1.8)
                shade=shade.lerp(color('ffbd7d'),min(.93,luster*(.23+.75*f)))
                shade*=1-.095*exp(-((delta+28)/12)**2)
                shade*=.97+.034*cos(u*13+t*4+seed)
            row.append((p,shade))
        rows.append(row)
        pickup.append((center,width,normal,w,d))
    grid(name,rows)
    # Painted contours on the actual lock surface, independently tapered at both ends.
    if glint and not back:
        for k,(left,right,u,thick,hue) in enumerate([(.055,.97,.87,1.48,'702c32'),(.21,.91,-.77,.76,'863435'),(.23,.75,-.42,.67,'f9a95c')]):
            path=[]
            for i,(center,width,normal,w,d) in enumerate(pickup):
                t=i/(len(pickup)-1)
                if not left<t<right:continue
                h=(t-left)/(right-left)
                v=min(.98,u+.072*sin(pi*h+seed+k)+.07*sin(pi*h*2))
                pos=center+width*(v*w)+normal*(sqrt(1-v*v)*d+.32)
                path.append((*pos,.18+thick*sin(pi*h)**.63))
            if len(path)>2:
                line('Hair · brush line',path,hue,detail=1,sides=4)
        # Small glints with hard centres sit just above the soft reflected band.
        for k in range(3):
            target=804+sin(4*seed+k)*9+9*k
            point=min(range(len(pickup)),key=lambda i:abs(pickup[i][0].z-target))
            if not 1<=point<len(pickup)-1:continue
            center,width,normal,w,d=pickup[point]
            if abs(center.z-target)>25:continue
            u=-.43+.36*k+.12*sin(seed)
            here=center+width*(u*w)+normal*(sqrt(1-u*u)*d+.95)
            size=2.1+4.6*(1+cos(seed*3.73+2*k))
            tangent=(pickup[point+1][0]-pickup[point-1][0]).normalized()
            path=[(*(here-tangent*size),.2),(*here,size*.47),(*(here+tangent*size*.93),.18)]
            line('Hair · reflected light',path,'ffd487',detail=2,sides=5)


# Cover the rear in layers. The longest tips curve up at either side of the collar.
for n in range(-6,7):
    a=pi+n*.266
    def ray(r,z,w,d,bend=0):
        return (sin(a+bend)*r,10-cos(a+bend)*r*.97,z,w,d)
    long=23*cos(n*3.5)+19*sin(n*1.35)
    lock('Hair · nape',[ray(16,947,9,8),ray(125,917,42,19,.09),ray(211,836,54,27,.06),
         ray(243,711,51,26),ray(232,581,48,22,-.07),ray(203,514+long,24,14,-.12),
         ray(220,486+long,1,1,-.23)],(sin(a),-cos(a),.23),n,True)
for n in range(-5,6):
    a=pi+n*.294
    lock('Hair · crown',[ray(8,950,10,13),ray(130,926,38,24,-.18),ray(225,844,56,23,-.14),
         ray(255,738,54,25,-.06),ray(257,647+24*sin(n*2.31),32,16,.07),ray(279,566+52*cos(n*3),.5,.4,.22+.086*sin(n*2))],
         (sin(a),-cos(a),.4),n*.6)
for s in (-1,1):
    def strand(knots,axis,seed,shine=True):
        lock('Hair · cheek',[(s*x,y,z,w,d) for x,y,z,w,d in knots],(s*axis[0],axis[1],axis[2]),seed,False,shine)
    strand([(24,10,949,20,14),(148,-58,906,62,27),(231,-73,805,69,25),(253,-41,697,54,25),
            (247,-26,630,30,15),(284,-37,605,1,.5)],(.94,-.41,.25),s+5)
    strand([(156,12,856,45,15),(234,11,740,50,23),(250,24,621,45,17),(250,24,551,24,11),(292,15,532,1,.5)],(1,-.25,0),s,False)
    strand([(124,-77,878,35,15),(203,-118,790,54,23),(221,-118,692,41,26),
            (210,-113,620,32,18),(192,-119,576,13,10),(203,-137,536,1,.3)],(.63,-.92,.24),s+1)
    strand([(191,-69,792,34,18),(229,-80,714,34,22),(225,-85,648,21,13),(240,-87,580,1,1)],(.64,-1,0),s,False)
    strand([(210,44,727,27,24),(213,0,609,31,26),(189,-4,530,24,14),(207,-38,493,1,1)],(.74,-.72,.01),s,False)

# Side part, broad curved fringe and a loose cowlick. No hat or ornaments.
section=7
forelocks=[
    [(-64,0,932,30,22),(-142,-94,891,59,22),(-199,-140,802,53,22),(-200,-150,723,43,17),(-168,-163,662,1,1)],
    [(4,-15,940,28,19),(102,-95,923,60,19),(167,-158,851,66,21),(194,-172,761,38,20),(216,-155,710,2,1)],
    [(-17,-7,941,23,15),(-115,-101,916,61,23),(-164,-163,847,51,27),(-181,-175,772,43,22),(-232,-156,704,.4,.4)],
    [(17,-16,948,32,17),(60,-118,928,61,26),(115,-204,841,63,25),(161,-197,767,46,19),(180,-188,718,22,14),(161,-174,668,.7,.3)],
    [(-6,-7,953,24,19),(-75,-124,929,67,24),(-107,-213,836,62,24),(-133,-215,778,49,18),(-132,-222,723,26,12),(-104,-206,678,.5,.5)],
    [(17,-10,951,23,19),(18,-130,936,58,28),(57,-221,846,58,25),(85,-226,779,48,18),(138,-207,727,12,11),(155,-189,710,.5,.5)],
    [(13,4,949,16,16),(-23,-128,939,56,27),(-46,-216,846,60,27),(-38,-244,764,48,18),(-18,-246,711,29,12),(36,-233,665,.5,.5)],
    [(-20,-180,881,21,13),(0,-235,835,37,20),(22,-251,764,29,12),(42,-235,725,15,10),(81,-217,698,.5,.5)]]
for i, data in enumerate(forelocks):
    lock('Hair · fringe',data,(data[2][0]/240,-1,.45),i)
lock('Hair · cowlick',[(-41,11,923,13,8),(-12,22,977,16,9),(36,19,997,13,7),(76,8,994,7,4),(94,-5,976,.4,.4)],(0,-1,0),3,False,False)
lock('Hair · sprout',[(-28,11,933,12,8),(-52,13,968,12,7),(-84,17,974,6,4),(-103,3,963,.4,.4)],(0,-1,0),1,False,False)

# Loose strands split the fringe and curl out from behind both ears. Each has its
# own root, tapered tip and tangential direction, including in silhouette.
for s in (-1,1):
    def wisp(knots,axis,seed):
        lock('Hair · wisps',[(s*(x+(5 if s==1 else -5)*sin(z/23)),y,z+(9 if s==1 else -9)*sin(x/29),w,d) for x,y,z,w,d in knots],(s*axis[0],axis[1],axis[2]),seed,False,False)
    wisp([(186,-111,795,19,9),(202,-155,703,24,17),(193,-171,651,13,10),
          (166,-159,600,9,6),(148,-163,591,.1,.1)],(.54,-1,.25),s)
    wisp([(235,-88,716,16,15),(221,-112,637,24,15),(223,-114,573,17,10),
          (242,-136,525,11,7),(234,-154,502,6,4),(209,-160,498,.4,.3)],(.6,-.78,.05),s)
    wisp([(236,7,688,26,15),(243,-26,613,32,16),(250,-54,560,24,17),
          (276,-56,524,18,11),(305,-52,522,7,6),(315,-53,540,1,1)],(.37,-1,.11),s)
    wisp([(250,27,677,19,15),(266,-11,610,20,13),(293,-19,581,11,7),
          (316,-26,586,5,3),(326,-28,605,.2,.3)],(.68,-1,.2),s)
    wisp([(193,5,632,20,15),(188,-37,553,27,15),(178,-33,511,20,12),
          (151,-36,495,8,5),(141,-57,507,.2,.3)],(.4,-1,.23),s)
    wisp([(197,-11,610,24,17),(222,-15,560,33,22),(229,-19,502,23,15),
          (253,-27,470,13,9),(278,-26,477,.2,.2)],(.55,-1,.17),s)
    wisp([(163,-167,868,10,6),(218,-162,803,15,9),(233,-156,742,12,7),
          (253,-142,704,9,5),(280,-125,707,.5,.5)],(.45,-1,.1),s)
    wisp([(65,-219,864,10,7),(80,-241,801,10,6),(98,-238,757,8,4),(91,-219,703,4,3),(100,-212,682,.15,.1)],(0,-1,.16),s)
    line('Hair · flyaway',[(s*225,-79,700,.6),(s*250,-70,632,2.7),(s*268,-72,589,2),(s*306,-55,566,1.55),(s*325,-46,580,.1)],'b35d43')
    line('Hair · curl',[(s*227,-95,633,1),(s*232,-133,574,2.9),(s*239,-143,532,2),(s*225,-157,511,1),(s*206,-156,519,.1)],'894337')
    line('Hair · loose end',[(s*184,-191,715,1),(s*172,-181,641,2.7),(s*155,-175,611,2),(s*128,-175,594,.1)],'a64332')
for x,y,z,offset in [(-69,-243,802,-7),(-11,-258,804,3),(133,-214,792,9)]:
    line('Hair · split end',[(x,y,z,3),(x+offset,y-6,z-44,4),(x+12+offset,y-3,z-86,3),(x+42+offset,y+9,z-125,.2)],'ac4a30')

# Swept forelock, a parting line and flicks above the temples break up the round crown.
lock('Hair · part',[(-14,-6,949,10,11),(-70,-72,947,38,17),(-122,-134,902,36,18),
      (-171,-159,837,25,14),(-198,-172,787,14,8),(-191,-179,741,.5,.3)],(-.36,-1,.61),2.6)
lock('Hair · sweep',[(8,-24,951,21,15),(62,-91,945,44,20),(116,-139,910,49,21),
      (159,-165,857,36,18),(205,-155,819,17,9),(238,-145,819,.4,.5)],(.56,-1,.58),4.4)
lock('Hair · ribbon',[(-34,-24,938,9,9),(8,-75,956,33,21),(42,-160,919,35,18),
      (41,-222,861,24,16),(19,-255,791,9,6),(25,-261,757,.5,.5)],(0,-1,.54),2.4)
lock('Hair · flick',[(-159,-144,817,10,7),(-206,-160,749,21,13),(-234,-174,694,16,9),
      (-268,-154,681,9,7),(-288,-136,696,.4,.3)],(-.5,-1,.17),-1,False,False)
lock('Hair · flick',[(172,-132,844,10,8),(205,-162,788,24,16),(224,-165,746,15,9),
      (250,-152,722,9,6),(268,-138,734,.4,.4)],(.5,-1,.16),3,False,False)
for s in (-1,1):
    line('Hair · tip light',[(s*238,-64,593,1),(s*266,-78,537,1.9),(s*295,-65,520,.1)],'d6744b')
    line('Hair · crown wisp',[(s*17,-10,949,3),(s*86,-99,951,2.2),(s*150,-112,909,1.8),(s*192,-118,852,.1)],'b45535')
# Sea-glass mantle, linen overshirt, shorts and boots.
section=0
gold, gilt, seal, teal, sea, fog, milk = 'efb65b', 'ffe99a', '653539', '195664', '379384', '86d7b5', 'fff1d3'
lathe('Neck',[(395,46,49,0,0),(512,52,49,0,0)],'ffd2ae')
lathe('Shirt',[(182,1,1,0,0),(186,138,99,0,0,'ad7055'),(191,144,104,0,0,'d39b71'),
               (196,146,105,0,0),(214,142,104,0,0),(281,105,78,0,0,'ddac8e'),(309,100,79,0,0),
               (365,122,94,0,0),(417,127,85,0,0),(452,85,75,0,0),(467,45,50,0,0)],milk,54,.055)
def hem(a,z):
    fold=1+.055*(.42*cos(7*a)+.58*sin(9*a))
    return ((148-(z-197)*.21)*fold*sin(a),-(106-(z-197)*.048)*fold*cos(a),z)
for z,c in [(199,'bb7b48'),(209,'f7c670')]:
    line('Shirt hem',[hem(tau*i/72,z) for i in range(73)],c,1.9,1,6,(0,0,1))
lathe('Belt',[(255,124,94,0,0,seal),(260,124,96,0,0),(295,119,97,0,0),(300,116,94,0,0,seal)],'814330')
for z in (260,296):
    loop('Edge binding',0,0,z,124 if z==260 else 120,97,'bb7549',1.9)
for s in (-1,1):
    line('Panel piping',[(s*15,-96,393),(s*18,-95,360),(s*18,-95,305)],'dbad76',2)
    line('Hem pleat',[(s*34,-99,252,1),(s*45,-104,228,2),(s*53,-102,216,.6)],'d2a578')
    for i in (0,1,2):
        a=.35+i*.25
        oval('Rivet',(s*122*sin(a),-98*cos(a)-1,280),(3,3,3),gold,7,4)
for z in (322,350,376):
    oval('Linen button',(0,-98,z),(5,4,5),gold,8,5)
line('Brass buckle',[(-19,-101,261),(-21,-101,298),(21,-101,298),(19,-101,261),(-19,-101,261)],gold,4,2)
line('Tongue',[(-19,-104,281),(4,-104,281)],gilt,3)

for s in (-1,1):
    section=2+(s>0)
    a=s*67
    lathe('Breeches',[(135,45,54,a,0,seal),(147,57,62,a,0,'413244'),(185,63,67,a,0),
                      (218,67,70,s*54,0),(238,47,62,s*50,0)],'514255',28,.04)
    lathe('Sock',[(72,38,41,a,0),(132,39,40,a,0),(144,45,48,a,0),(151,43,43,a,0)],milk,24)
    loop('Sock border',a,0,136,41,45,'bb8059',2)
    lathe('Sole',[(1,1,1,a,-19),(2,56,81,a,-20),(8,59,84,a,-21),(19,60,85,a,-21,'6d3c33'),
                  (23,55,81,a,-21,'dc8f50')],'44283a')
    lathe('Boot',[(19,57,83,a,-20,'8d4535'),(29,58,84,a,-21),(45,56,81,a,-22,'b36741'),
                  (57,50,69,a,-16,'c0744c'),(67,44,54,a,-3),(81,43,48,a,1,'693139'),
                  (106,46,53,a,1),(120,50,55,a,0),(121,36,44,a,0)],'90442f')
    lathe('Turned cuff',[(98,49,56,a,1,'5f3236'),(103,52,57,a,1),(122,55,59,a,0,'d98c53'),
                       (126,55,59,a,0),(128,36,41,a,0,'6e3431')],'b05a32')
    loop('Cuff binding',a,0,123,55,59,'f7c46e',2.8)
    loop('Welt',a,-21,21,58,84,'e4934c',2)
    for i in range(3):
        z=59+14*i; y=(-88,-58,-53)[i]
        for k in (-1,1):
            oval('Eyelet',(a+k*17,y,z),(4,4,4),gold,7,4)
            line('Bootlace',[(a+k*18,y,z),(a,y-5,z+4),(a-k*16,(-61,-54,-54)[i],z+12)],milk,2,2,5)
    line('Leather glint',[(a-38,-84,46,1),(a-26,-91,50,3),(a-6,-97,52,1)],'f4ad68')
    section=4+(s>0)
    line('Sleeve',[(s*85,0,414,46,49),(s*131,0,378,50,51),(s*156,-8,332,45,47),
                   (s*175,-28,302,50,51),(s*187,-42,282,34,39)],'ffedcb',detail=4,sides=18)
    line('Rolled cuff',[(s*178,-32,297,44,50),(s*185,-39,290,48,52),(s*195,-47,277,45,48),
                        (s*195,-50,272,34,37)],'a55836',sides=16)
    for z,y,x in [(293,-36,184),(277,-47,195)]:
        line('Sleeve binding',[(s*(x-2),y+2,z+2,47,51),(s*x,y,z,48,52),(s*(x+2),y-1,z-3,46,50)],gold,sides=16)
    oval('Mitten palm',(s*205,-61,246),(32,33,34),'ffdfbc',16,10,s*.4)
    oval('Thumb',(s*185,-86,250),(13,14,18),'ffdbb6',10,6,s*.27)
    for i in range(3):
        oval('Fingers',(s*(198+i*11),-74,226+i*3),(10,15,12),'ffddbb',9,6)

# Circle-cut cape with a V opening, ivory-gold edging and a little compass brooch.
section=6

def cape(a,t):
    # t starts at the neckline. Opening widens as the cloth falls over the shoulders.
    w=75+183*t**.57; d=69+104*t**.58
    wave=cos(a*10+.38*t)+.35*cos(6*a-t)
    h=1+.047*t*wave
    z=471-t*(135-13*sin(a)**2+88*(1-cos(a))*.5)+7*t*t*wave
    return Vector((w*sin(a)*h,-d*cos(a)*h,z))


def arc(sign, u, t):
    start=.057+.68*t**1.35
    return sign*(start+(pi-start)*u)


for s in (-1,1):
    rows=[]
    for t in [0,.12,.24,.4,.52,.64,.77,.84,.88,.895,.91,.925,.94,.96,.98,.99,1]:
        row=[]
        for j in range(49):
            a=arc(s,j/48,t)
            p=cape(a,t)
            f=.24+.52*(1-t)+.28*cos(10*a+.38*t)-.14*sin(a)
            shade=mix('194357','44ac8e',f)
            if t==.895:
                shade=color(fog)*.94
            if t>=.98:
                shade=color(gold if t<1 else '914d35')
            if j==0:
                shade=color(gilt)
            row.append((p,shade))
        rows.append(row)
    grid('Scalloped mantle',rows,False,s>0)
    line('Gold binding',[cape(arc(s,0,i/16),i/16) for i in range(17)],gold,3.3,2)
    line('Cape hem',[cape(arc(s,i/45,1),1) for i in range(46)],gold,2.9,1)
    for i in range(9):
        a=s*(.9+i*.252)
        gem=[]
        for da,t in [(0,.775),(-.031,.843),(0,.877),(.031,.843),(0,.775)]:
            gem.append(cape(a+da,t)+Vector((sin(a)*1.6,-cos(a)*1.6,1.3)))
        line('Embroidered compass points',gem,'ffe598',1.6,1,5)
# Folded scarf. Ends are short enough to stay above the moving knee.
lathe('Scarf',[(416,78,102,0,-13,'a13131'),(430,105,124,0,-16),(458,121,128,0,-12,'ff7746'),
               (471,114,116,0,-11),(485,76,92,0,-5,'ae322c'),(486,42,65,0,0)],'e84f31',40,.036)
line('Scarf fold',[(-111,-53,457,1),(-81,-112,448,5),(-20,-141,438,6),(43,-136,438,5),(100,-74,458,1)],'ae3131')
line('Scarf glint',[(-96,-91,467,1),(-60,-126,461,4),(-10,-145,455,2)],'ffb563')
for sign in (-1,1):
    line('Scarf tip',[(0,-134,435,12,7),(sign*14,-139,406,24,9),
                      (sign*31,-140,376,21,7),(sign*43,-135,354-12*sign,1,1)],'d9432d',detail=3,sides=12)
oval('Clasp',(0,-153,426),(27,12,27),seal,20,10)
oval('Gold rim',(0,-159,427),(23,10,23),gold,20,10)
oval('Sea glass',(0,-165,427),(17,7,17),'17656e',16,9)
for k in range(4):
    a=k*pi/2+.38
    line('Needle',[(0,-173,427,4),(sin(a)*18,-173,427+cos(a)*18,.3)],gilt,detail=2)
oval('Spark',(-8,-173,438),(3,1,3),'ffffff',8,4)

# Keep a real Blender scene with named editable parts. The compact runtime data
# uses a point colour set and rigid groups, sharing just the face texture.
positions, uvs, shades, joints, tris = [], [], [], [], []
# Bake short-range contact shading at seams, beneath locks, around the chin and cuffs.
# The vertex shader can then animate the portrait in any scene without a shadow atlas.
vertices, faces = [], []
for col in collections:
    for ob in col.objects:
        offset=len(vertices)
        vertices.extend(v.co.copy() for v in ob.data.vertices)
        faces.extend([tuple(offset+k for k in f.vertices) for f in ob.data.polygons])
bvh=BVHTree.FromPolygons(vertices,faces)
probes=[]
for i in range(16):
    h=sqrt((i+.5)/16)
    probes.append(Vector((sqrt(1-h*h)*cos(i*2.39996),sqrt(1-h*h)*sin(i*2.39996),h)))

def ambient(obj):
    m=obj.data
    if obj.name.startswith(('Hair · brush','Hair · reflected','Hair · flyaway')):return
    portrait=obj.name.startswith('Porcelain')
    reach=62 if portrait else 36
    for v,pig in zip(m.vertices,m.color_attributes['Pigment'].data):
        n=v.normal
        if n.length<.1:continue
        q=n.to_track_quat('Z','Y')
        origin=v.co+n*.76
        cover=0
        for direction in probes:
            hit=bvh.ray_cast(origin,q@direction,reach)[3]
            if hit is not None:cover+=1-hit/reach
        if cover:
            shadow=cover/len(probes)
            r,g,b,a=pig.color_srgb
            coeff=(.12,.3,.3) if portrait else (.27,.39,.3)
            pig.color_srgb=(r*(1-coeff[0]*shadow),g*(1-coeff[1]*shadow),b*(1-coeff[2]*shadow),1)

for group, col in enumerate(collections):
    for ob in col.objects:
        ambient(ob)
        data=ob.data
        data.calc_loop_triangles()
        offset=len(positions)
        tris.extend([tuple(offset+k for k in tri.vertices) for tri in data.loop_triangles])
        tex=[white]*len(data.vertices)
        if data.uv_layers.active:
            for lp in data.loops:
                u,v=data.uv_layers.active.data[lp.index].uv
                tex[lp.vertex_index]=(u,1-v)
        uvs.extend(tex)
        for v, pigment in zip(data.vertices, data.color_attributes['Pigment'].data):
            x,y,z=v.co
            positions.append((-y,z,-x))
            shades.append(pigment.color_srgb[:3])
            joints.append(group)
verts=np.array(positions)/1000
faces=np.asarray(tris,dtype='i')
assert len(verts)<65536 and faces.max()<len(verts)
np.savez(OUT/'wayfarer.npz',pos=verts,idx=faces.ravel(),uv=np.array(uvs),srgb=np.array(shades),parts=np.array(joints))
print('Wayfarer',len(verts),len(faces),verts.min(0),verts.max(0))
cam=bpy.data.cameras.new('Portrait camera')
cam.type='ORTHO'; cam.ortho_scale=1140; cam.clip_end=10000
photo=bpy.data.objects.new('Front',cam);scene.collection.objects.link(photo)
photo.location=(0,-3700,826);photo.rotation_euler=(Vector((0,0,496))-photo.location).to_track_quat('-Z','Y').to_euler()
scene.camera=photo
scene.world=bpy.data.worlds.new('Ivory');scene.world.use_nodes=True
scene.world.node_tree.nodes.get('Background').inputs[0].default_value=(1,.87,.72,1)
scene.render.engine='CYCLES';scene.cycles.samples=6;scene.cycles.use_denoising=False
scene.render.resolution_x=780;scene.render.resolution_y=1024;scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
for screen in bpy.data.screens:
    for a in screen.areas:
        if a.type=='VIEW_3D':
            space=a.spaces.active;space.clip_end=10000
            space.region_3d.view_distance=1540;space.region_3d.view_location=(0,0,502)
            space.region_3d.view_rotation=photo.rotation_euler.to_quaternion()
            space.region_3d.view_perspective='ORTHO';space.overlay.show_overlays=False
            space.shading.type='MATERIAL'
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'旅人.blend'),compress=True)
for angle,name in [(0,'front'),(.78,'turn'),(1.571,'side'),(3.142,'back')]:
    photo.location=(3700*sin(angle),-3700*cos(angle),826)
    photo.rotation_euler=(Vector((0,0,496))-photo.location).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath=str(OUT/('fit-'+name+'.png'))
    bpy.ops.render.render(write_still=True)
