"""Tidewatch's four travellers. From the root of the repository run
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P scripts/isle-characters.py

Sculpted in Y-up (+Z toward viewer) to match the game. The Blender file keeps
separate meshes and articulation pivots. Its studio and lights are local only.
"""
from collections import defaultdict
from math import sin, cos, pi, tau, sqrt, atan2
from pathlib import Path
from mathutils import Vector
import sys

import bpy

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'dist/isle-art'
MODULE = ROOT / 'plugin/workbenches/ema-friends/ui/isle/characters.js'
ART.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.render.resolution_percentage = 100
scene.cycles.samples = 6
scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'Standard'
scene.render.image_settings.file_format = 'PNG'
scene.render.resolution_x, scene.render.resolution_y = 1880, 810

SKIN, BLUSH, PEACH, LIP = 'ffddc1', 'ffb29b', 'ee947c', '963f43'
INK, ROSE, WHITE, GOLD, IVORY = '342133', 'c7494e', 'fffdf4', 'ffce62', 'ffe6b5'
OAK, TAN, SEPIA, SHOE = '8c4935', 'c27a45', '572d2d', '482737'
WOOL, LINEN, LACE = 'fff6df', 'f2cda0', 'fffbe7'
PAL = {
    'hero': ('382132','5f3730','854a30','b7754d','e2ab73'),
    'sage': ('1c1b30','302e45','374653','636483','a699ab'),
    'star': ('633030','99452d','bb5c34','ed9052','ffca79'),
    'tide': ('545581','828db7','a6bddd','d6e4f4','fffafa'),
}
IRIS = {
    'hero': ('173047','126878','4fc5bc','b5ffde'),
    'sage': ('392336','654146','b57652','ffcf79'),
    'star': ('502332','993e29','ed8331','ffe886'),
    'tide': ('162b54','2f559d','55a8ee','c1fff7'),
}
BIND = {'head': (0,1.575,.006), 'eye':(0,1.875,.443), 'body':(0,.89,0)}
for sign, side in [(-1,'R'),(1,'L')]:
    BIND['arm'+side] = (.281*sign,1.326,0)
    BIND['leg'+side] = (.165*sign,.774,0)


def rgb(key):
    def linear(x):
        f=x/255
        return f/12.92 if f<=.04045 else ((f+.055)/1.055)**2.4
    return tuple(linear(x) for x in bytes.fromhex(key))+(1,)


materials={}
models={}


def material(code):
    if code not in materials:
        m=bpy.data.materials.new(code)
        m.diffuse_color=rgb(code)
        p=m.node_tree.nodes['Principled BSDF']
        p.inputs['Base Color'].default_value=rgb(code)
        p.inputs['Roughness'].default_value=.87
        p.inputs['Specular IOR Level'].default_value=.10
        # Partial fill keeps the hand-painted values readable in the studio.
        p.inputs['Emission Color'].default_value=rgb(code)
        p.inputs['Emission Strength'].default_value=.38
        materials[code]=m
    return materials[code]


def to_blender(v):
    return Vector((v[0],-v[2],v[1]))


# Vary proportions in bind space, before the seven articulation pivots are
# applied. Shorter round faces and a longer stride keep the silhouette readable.
def shape(part,v):
    x,y,z=v
    leg,waist,width,chin={'hero':(1.23,1.06,.865,.90),'sage':(1.26,1.07,.811,.83),
        'star':(1.185,1.08,.872,.89),'tide':(1.12,1.07,.852,.918)}[actor]
    if part in ('head','eye'):
        base=.778*leg+(.797*waist)
        return (x*width*(1-.085*max(0,1.99-y)), base+(y-1.575)*chin, z*width)
    return (x*.907, min(.778,y)*leg+max(0,y-.778)*waist,z*.94)


def start(name):
    global actor, groups, coll, part, hair, PIVOTS
    actor=name
    PIVOTS={k:shape(k,v) for k,v in BIND.items()}
    hair=PAL[name]
    coll=bpy.data.collections.new(name.title()+' · Tidewatch')
    scene.collection.children.link(coll)
    def joint(label,center):
        obj=bpy.data.objects.new(label,None)
        coll.objects.link(obj)
        obj.empty_display_size=.065
        obj.location=to_blender(center)
        return obj
    root=joint(name,(0,0,0))
    groups={k:joint(k,v) for k,v in PIVOTS.items()}
    for key,g in groups.items():
        g.parent=groups['head'] if key=='eye' else root
        if key=='eye':g.location-=groups['head'].location
    models[name]=(root,groups,PIVOTS)
    part='head'


def mesh(label,vertices,faces,colors):
    geo=bpy.data.meshes.new(label)
    origin=to_blender(PIVOTS[part])
    geo.from_pydata([to_blender(shape(part,v))-origin for v in vertices],[],faces)
    palette={}
    if isinstance(colors,str):colors=[colors]*len(faces)
    for c in dict.fromkeys(colors):
        palette[c]=len(geo.materials)
        geo.materials.append(material(c))
    for poly,key in zip(geo.polygons,colors,strict=True):
        poly.material_index=palette[key]
        poly.use_smooth=True
    geo.update()
    obj=bpy.data.objects.new(label,geo)
    coll.objects.link(obj)
    obj.parent=groups[part]
    return obj


def skin(label,rings,color,caps=True,flip=False,closed=True):
    n=len(rings[0])
    points=[p for ring in rings for p in ring]
    faces=[]
    colors=[]
    for j in range(len(rings)-1):
        for i in range(n if closed else n-1):
            a=j*n+i
            b=j*n+(i+1)%n
            faces.append((a,b,b+n,a+n))
            colors.append(color(i,j) if callable(color) else color)
    if caps:
        faces.extend((tuple(range(n-1,-1,-1)),tuple(range(len(points)-n,len(points)))))
        colors.extend((colors[0],colors[-1]))
    if flip:faces=[f[::-1] for f in faces]
    return mesh(label,points,faces,colors)


def roundform(label,profile,color,n=16):
    """A succession of (height, width, depth, x offset, z offset) sections."""
    rings=[]
    for row in profile:
        y,w,d,x,z=(*row,*([0]*(5-len(row))))
        rings.append([(x+sin(i*tau/n)*w,y,z+cos(i*tau/n)*d) for i in range(n)])
    return skin(label,rings,color)


def bead(label,p,r,color,n=9,m=5,turn=0):
    x,y,z=p
    w,h,d=r if isinstance(r,tuple) else (r,r,r)
    rows=[]
    for j in range(m):
        el=pi*((j+.22)/(m-.56)-.5)
        a=cos(el)
        u=h*sin(el)
        rows.append([(x+w*a*sin(i*tau/n)*cos(turn)-u*sin(turn),
                      y+u*cos(turn)+w*a*sin(i*tau/n)*sin(turn),
                      z+d*a*cos(i*tau/n)) for i in range(n)])
    return skin(label,rows,color)


def strand(label,sections,color,n=8,axis=(0,0,1)):
    """Stroke through xyz knots, radius across stroke then depth. The section's
    front is transported with the centerline to avoid twisted hair ribbons."""
    centers=[Vector(s[:3]) for s in sections]
    rows=[]
    normal=Vector(axis)
    for i,(s,p) in enumerate(zip(sections,centers)):
        tangent=(centers[min(i+1,len(centers)-1)]-centers[max(i-1,0)]).normalized()
        u=tangent.cross(normal).normalized()
        v=u.cross(tangent).normalized()
        normal=v
        w=s[3]
        d=s[4] if len(s)>4 else w
        rows.append([p+u*(w*sin(tau*j/n))+v*(d*cos(tau*j/n)) for j in range(n)])
    return skin(label,rows,color)


def facepatch(label,points,color,project,mirror=1):
    # Triangulate around an independent middle point so that broad shapes
    # follow the curved cheek surface even in a three-quarter close-up.
    x=sum(p[0] for p in points)/len(points)
    y=sum(p[1] for p in points)/len(points)
    cp=[(mirror*a,b,project(a,b)) for a,b in [*points,(x,y)]]
    n=len(points)
    order=sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(cp[:n],cp[1:n]+cp[:1]))
    faces=[(n,i,(i+1)%n) for i in range(n)]
    return mesh(label,cp,faces if order>0 else [f[::-1] for f in faces],color)


def mark(label,x,y,w,h,depth,color,project,s=1,n=12,turn=0):
    points=[]
    for i in range(n):
        a=tau*i/n
        dx,dy=cos(a)*w,sin(a)*h
        points.append((x+dx*cos(turn)-dy*sin(turn),y+dy*cos(turn)+dx*sin(turn)))
    facepatch(label,points,color,lambda x,y:project(x,y)+depth,s)


def ribbon(label,path,c,project,s=1):
    rows=[]
    for i,(x,y,w) in enumerate(path):
        a=path[max(0,i-1)]
        b=path[min(len(path)-1,i+1)]
        angle=atan2(b[1]-a[1],b[0]-a[0])
        dx,dy=sin(angle)*w,-cos(angle)*w
        rows.append([(s*u,v,project(u,v)) for u,v in [(x-dx,y-dy),(x+dx,y+dy)]])
    skin(label,rows,c,False,s<0,False)


FACE=[(1.496,.065,.077,0,.032),(1.523,.177,.219,0,.041),
      (1.581,.294,.312,0,.053),(1.687,.407,.391,0,.048),
      (1.774,.458,.427,0,.032),(1.876,.477,.437,0,.022),
      (1.987,.483,.428,0,.018),(2.114,.472,.41,0,.006),
      (2.231,.429,.376),(2.352,.311,.278),(2.404,.135,.127)]


def cheek(x,y):
    for a,b in zip(FACE,FACE[1:]):
        if a[0]<=y<=b[0]:
            t=(y-a[0])/(b[0]-a[0])
            w,d,_,z=[u+(v-u)*t for u,v in zip((*a,0,0)[1:5],(*b,0,0)[1:5])]
            return z+d*sqrt(max(.012,1-(x/w)**2))
    raise ValueError(y)


def face():
    global part
    part='head'
    roundform('Porcelain',FACE,lambda i,j:'f3ab8b' if j==0 else 'ffcbab' if j==1 else SKIN,36)
    for s in [-1,1]:
        bead('Ear',(.452*s,1.79,.016),(.075,.104,.066),SKIN)
        bead('Ear inner',(.487*s,1.796,.057),(.035,.063,.034),PEACH)
        mark('Rouge wash',.283,1.779,.060,.021,.007,'ffb7a6',cheek,s)
        ribbon('Brow',[(.094,2.021,.002),(.151,2.059,.012),(.218,2.074,.012),(.264,2.067,.002)],
               hair[1],lambda x,y:cheek(x,y)+.012,s)
        part='eye'
        # A short dry-brush lid, a dark iris and one light fleck. A face
        # occupies only a few dozen pixels at the ordinary walking zoom.
        lift,span,iris_h={'hero':(.016,.089,.067),'sage':(-.014,.091,.061),
            'star':(.022,.099,.073),'tide':(-.008,.084,.075)}[actor]
        iris=IRIS[actor]
        def eye(x,y):
            return .441-(x-.19)*.395-(x-.19)**2*1.09-(y-1.875)**2*.73
        def loc(u,v):
            return (.193+u*span,1.884+v*iris_h+lift*u)
        def line(label,points,c):
            ribbon(label,[(*loc(u,v),t) for u,v,t in points],c,lambda x,y:eye(x,y)+.03,s)
        facepatch('Rice white',[loc(u,v) for u,v in [(-1,.23),(-.57,.8),(.15,.98),(.93,.63),(.86,-.43),(.51,-.79),(-.4,-.82),(-.86,-.42)]],
                  'fff6df',lambda x,y:eye(x,y)+.006,s)
        mark('Iris outline',.185,1.884,span*.708,iris_h*1.02,.012,INK,eye,s,16)
        mark('Iris',.185,1.879,span*.585,iris_h*.89,.016,iris[1],eye,s)
        mark('Ink',.185,1.902,span*.551,iris_h*.69,.019,iris[0],eye,s)
        mark('Amber edge',.185,1.884-iris_h*.65,span*.424,iris_h*.212,.021,iris[2],eye,s)
        mark('Glint',.186-s*.023,1.913,.013,.014,.027,WHITE,eye,s,9)
        line('Lash',[(-1.15,.21,.002),(-.81,.71,.01),(-.28,.99,.015),(.34,1.01,.018),(.93,.72,.017),(1.31,1.01,.001)],INK)
        line('Corner',[(.86,.71,.016),(1,.31,.008),(.89,-.43,.001)],INK)
        if actor=='star':line('Lash tip',[(.81,.53,.011),(1.38,.58,.001)],INK)
        part='head'
    mark('Nose',.001,1.776,.012,.008,.005,'e7997e',cheek)
    mark('Nose light',-.006,1.785,.009,.008,.006,'fff5d6',cheek)
    smile={'hero':.013,'sage':.007,'star':.026,'tide':-.002}[actor]
    ribbon('Smile',[(-.062,1.717+smile,.002),(-.032,1.718,.006),(.003,1.714,.008),(.036,1.719,.006),(.060,1.716+smile,.001)],
           'ac5a53',lambda x,y:cheek(x,y)+.012)
    mark('Lip light',.0,1.668,.027,.005,.007,'fff4d6',cheek)


def charm(x,y,z,scale,style='star',part_color=GOLD):
    count=5
    if style=='star':
        points=[]
        for i in range(count*2):
            a=tau*i/(count*2)
            radius=scale*(.494 if i%2 else 1)
            points.append((x+radius*sin(a),y+radius*cos(a)))
        facepatch('Star backing',[(x+(a-x)*1.12,b-.006) for a,b in points],OAK,lambda *_:z-.004)
        for i in range(count*2):
            a,b=points[i],points[(i+1)%(count*2)]
            mesh('Brass facet',[(x,y,z+scale*.28),(*a,z),(*b,z)],[(0,2,1)],part_color if i%2 else IVORY)
    else:
        for i in range(5):
            a=tau*i/5
            bead('Petal',(x+sin(a)*scale*.6,y+cos(a)*scale*.6,z),(.31*scale,.51*scale,.176*scale),part_color,7,3,-a)
        bead('Heart',(x,y,z+.009),scale*.34,GOLD,7,3)


def lock(knots,angle=0,shade=0,shine=False):
    """Paint each lock with a shadow plane, local colour and a narrow rim."""
    axis=Vector((sin(angle),0,cos(angle)))
    def paint(i,j):
        idx=2 if i in (0,1,2,6,7) else 1 if i in (3,5) else 0
        if j==len(knots)-2 and idx>1:idx-=1
        return hair[max(0,min(3,idx+shade))]
    strand('Silk',knots,paint,8,axis)
    if shine:
        x,y,z,w,d=knots[2]
        a=Vector((x,y,z))+axis*(d*.956)
        dx=Vector((cos(angle),0,-sin(angle)))
        u=Vector((0,1,0))
        for j,(start,end) in enumerate([(-.72,.221),(.15,.36)]):
            p=a+dx*(w*start)+u*(.012*j)
            v=a+dx*(w*end)+u*(.019+.009*j)
            strand('Painted streak',[(*p,.003),(*p.lerp(v,.47),.012,.006),(*v,.002)],hair[4 if j else 3],5,axis)


def haircut():
    # A fitted skull cap and individual tapered locks. Lower at the nape,
    # with an open crescent over the forehead so no rim crosses the eyes.
    rings=[]
    for j in range(9):
        row=[]
        for i in range(40):
            a=tau*i/40
            edge=1.32+1.385*min(1,((1-cos(a))*.90)**.819)
            t=.055+(edge-.055)*(8-j)/8
            row.append((.531*sin(a)*sin(t),1.988+.546*cos(t),.503*cos(a)*sin(t)-.027))
        rings.append(row)
    skin('Crown',rings,lambda i,j:hair[2 if j>=4 or (j>1 and i%5<3) else 1])
    if actor=='hero':
        fringe=[(-.165,-.458,1.879,.084),(-.147,-.307,2.005,.134),(-.118,-.236,2.096,.096),
                (-.06,-.058,1.989,.128),(.069,.01,2.083,.096),(.131,.255,2.027,.122),(.166,.403,1.934,.102)]
    elif actor=='sage':
        fringe=[(-.117,-.431,1.742,.112),(-.113,-.309,2.032,.119),(-.091,-.191,2.015,.108),
                (-.066,-.103,2.061,.117),(.046,-.024,1.975,.122),(.102,.193,2.041,.134),(.148,.31,2.018,.105),(.158,.429,1.808,.112)]
    elif actor=='star':
        fringe=[(-.081,-.448,1.811,.108),(-.039,-.306,2.061,.128),(.03,-.145,2.022,.16),(.084,-.021,1.937,.134),
                (.133,.009,2.032,.091),(.114,.225,2.069,.136),(.115,.435,1.868,.121)]
    else:
        fringe=[(-.151,-.423,1.786,.092),(-.114,-.269,1.982,.116),(-.118,-.189,2.106,.109),(-.056,-.038,1.988,.124),
                (.06,.118,2.054,.123),(.112,.283,2.02,.112),(.145,.404,1.804,.108)]
    for i,(root,tip,low,w) in enumerate(fringe):
        rows=[]
        for k,(t,thick) in enumerate([(0,.23),(.31,.931),(.548,1),(.736,.676),(.918,.29),(1,.023)]):
            y=2.515-(2.515-low)*t**1.16
            x=root+(tip-root)*t+sin(pi*t)*(-.076 if actor=='sage' else (.101 if i>1 and actor!='hero' else -.066))
            z=.517*sqrt(max(.11,1-((y-1.99)/.56)**2-(x/.565)**2))-.012
            rows.append((x,y,z+.016*(i%2),w*thick*.969,w*thick*.291))
        # Lift the ends clear of the cap so the fringe ends in a point.
        for j in (-2,-1):
            x,y,z,r,d=rows[j]
            rows[j]=(x,y,z+.036,r,d)
        lock(rows,tip*.8,shine=i%2==1)
    for side in [-1,1]:
        tip={'hero':1.758,'sage':1.133,'star':1.482,'tide':1.656}[actor]
        # A pair in front of the ears. The outer arcs bend away from the cheek.
        for j in [0,1]:
            bend=.016 if j==0 else .065
            lock([(.204*side,2.462,.141,.069,.036),(.383*side,2.326,.212,.129,.075),
                  ((.461+bend)*side,2.121,.241-j*.103,.097,.049),
                  ((.459+bend)*side,1.94,.241-j*.082,.074,.047),
                  ((.454+bend)*side,(1.94+tip)*.5,.206-j*.066,.064,.056),
                  ((.4+bend+j*.118)*side,tip+j*.047,.207-j*.036,.004,.003)],
                 side*.98,shade=-j,shine=not j)
    # A fan of rear hair sections following the actual silhouette on rotation.
    for i in range(13):
        a=pi+(i-6)*.273
        x,z=sin(a),cos(a)
        wave=sin(i*13.761)
        def polar(r,y,w,d,drift=0):
            return (r*x+z*drift,y,r*z-.043-x*drift,w,d)
        rows=[polar(.127,2.498,.062,.038),polar(.382,2.355,.114,.056),
              polar(.509,2.108,.124,.074),polar(.506,1.881,.136,.078)]
        if actor=='hero':
            rows.extend([polar(.435,1.686,.113,.055,.045),polar(.383,1.537+wave*.066,.005,.004,-.011)])
        elif actor=='sage':
            rows.extend([polar(.468,1.456,.123,.086,.027),polar(.501,1.195,.128,.069,.087*wave),
                         polar(.566,.967,.098,.065,.027),polar(.49,.796+wave*.149,.004,.003,-.083*wave)])
        else:
            r=.53 if actor=='star' else .469
            rows.extend([polar(r,1.675,.11,.06,.055),polar(r-.034,1.558,.074,.053,.066),
                         polar(r-.056,1.491+wave*.169,.004,.003,.003)])
        lock(rows,a,shade=0 if i%3 else -1,shine=i%3==1)
    if actor=='hero':
        # Bias-cut red wool with an offset seam and folded leather band.
        crimson,mid,light='8b2336','ca3440','f05242'
        def edge(y,w,d,x,z):
            return [(x+w*sin(i*pi/16),y+.078*sin(i*pi/16)-.054*cos(i*pi/16),z+d*cos(i*pi/16)) for i in range(32)]
        skin('Beret',[edge(*p) for p in [(2.223,.48,.465,0,-.011),(2.242,.544,.527,0,-.008),
             (2.282,.561,.535,0,-.016),(2.307,.622,.598,-.052,-.029),(2.391,.645,.621,-.089,-.061),
             (2.52,.561,.542,-.081,-.081),(2.606,.373,.365,-.046,-.058),(2.647,.097,.099,-.047,-.058)]],
             lambda i,j:[crimson,'6c2434',crimson,mid,mid,light if i%8 else mid,light][j])
        strand('Stem',[(-.047,2.611,-.058,.043),(-.042,2.694,-.07,.036),(-.065,2.738,-.086,.024)],crimson)
        charm(.342,2.352,.448,.075)
    if actor=='star':
        ribbon_bow(-.237,2.43,-.34,1.814,'e04f35','813643')
        # Tied tuft and ribbon. Wispy loose curl above the crown.
        bead('Pony tie',(0,2.313,-.419),(.177,.142,.161),ROSE,12,5)
        for i in range(7):
            a=i*tau/7
            h=sin(a)
            lock([(0,2.308,-.414,.103,.103),(.111*h,2.395,-.586,.121,.098),
                  (.197*h,2.327,-.694+cos(a)*.082,.117,.102),(.233*h,2.016,-.671+cos(a)*.104,.121,.088),
                  (.176*h,1.805,-.663+cos(a)*.079,.091,.062),(.237*h,1.692+.075*cos(a),-.61,.003,.003)],pi-a,shine=i%2==0)
        strand('Cowlick',[(-.05,2.491,0,.052),(-.032,2.588,-.018,.045),(.014,2.666,-.011,.036),
                           (.112,2.699,-.006,.025),(.176,2.651,.011,.009),(.196,2.604,.026,.002)],hair[2])
        charm(.364,2.074,.458,.103)
    if actor=='sage':
        # Sage pins a pressed flower into an asymmetric green ribbon.
        ribbon_bow(-.48,2.028,.252,.921,'518470','315763')
        charm(-.457,2.054,.395,.122,'petal','fff2be')
        for i in range(2):charm(-.414+i*.052,2.01+i*.082,.389,.067-i*.016,'petal',LACE)
        bead('Leaf pin',(-.509,1.961,.368),(.036,.079,.023),'6ab391',8,4,-.71)
    if actor=='tide':
        # A white sailor cap with a navy band and swallow-tail tie.
        rows=[]
        for b,w,d in [(2.219,.536,.495),(2.286,.56,.529),(2.319,.574,.539),(2.371,.637,.623),(2.477,.612,.586),(2.536,.491,.474),(2.573,.11,.148)]:
            rows.append([(.048+sin(i*tau/32)*w,b-.092*sin(i*tau/32)+.034*cos(i*tau/32),-.077+d*cos(i*tau/32)) for i in range(32)])
        skin('Sailor cap',rows,lambda i,j:['243456','dd9c5e','2d4670','ffebcc','fffaeb','fffaf1'][j])
        ribbon_bow(.526,2.196,.184,.948,'335886','243758')
        charm(.437,2.219,.385,.079)
        for i in range(2):
            strand('Hair slide',[(.306,2.036+i*.054,.454,.009),(.413,1.983+i*.054,.392,.018),
                   (.464,1.951+i*.054,.359,.009)],'406db2' if i else GOLD)
        for s in [-1,1]:
            bead('Pearl earring',(.507*s,1.683,.115),.041,WHITE,7,4)


def ribbon_bow(x,y,z,scale,col,dark):
    for s in [-1,1]:
        def pt(u,v,t,w,d):
            return (x+s*scale*u,y+v*scale,z+t*scale,w*scale,d*scale)
        strand('Ribbon tails',[pt(.01,0,0,.017,.013),pt(.06,-.08,-.007,.041,.016),
                 pt(.081,-.138,.013,.039,.014),pt(.108,-.21,.018,.023,.013)],col)
        strand('Loop',[pt(0,0,0,.04,.036),pt(.085,.029,.003,.063,.042),pt(.14,.043,.011,.077,.051),
                 pt(.154,.038,.011,.059,.048)],lambda i,j:dark if i in [2,3,4,5] else col)
        bead('Pleat',pt(.101,.024,.056,.01,.01)[:3],(.052*scale,.007*scale,.006*scale),dark,7,3,s*.23)
    bead('Knot',(x,y,z+.041*scale),(.044*scale,.046*scale,.036*scale),col)


def pleats(base,shade,trim,length):
    rings=[]
    sections=[(length,.415,.316,.036),(length+.028,.413,.315,.036),
              (length+.059,.403,.305,.034),(length+.104,.392,.296,.027),
              (.793,.342,.272,.025),(.938,.289,.223,.009),(1.001,.253,.198,.002)]
    for y,w,d,k in sections:
        rings.append([((w+(-1 if i%4==0 else 1)*k)*sin(tau*i/48),y+cos(tau*i/4)*.007,
                          (d+(-1 if i%4==0 else 1)*k)*cos(tau*i/48)) for i in range(48)])
    skin('Box pleats',rings,lambda i,j:trim if j==1 else shade if i%4==0 or j==0 else base)


def coat():
    if actor=='hero':
        trim,main,edge='a35b36','d98237','ffd179'
        roundform('Linen shirt',[(.667,.324,.198),(.878,.279,.214),(1.31,.294,.196),(1.409,.155,.149)],WOOL)
        rings=[]
        for h,w,d,opening in [(.641,.372,.258,.247),(.695,.362,.25,.237),(.93,.319,.242,.16),
                                (1.194,.316,.228,.114),(1.325,.317,.215,.365),(1.396,.178,.15,.654)]:
            rings.append([(sin(t)*w,h,cos(t)*d) for t in (opening+i*(tau-2*opening)/28 for i in range(29))])
        skin('Caramel jacket',rings,lambda i,j:trim if j==0 else main,False,closed=False)
        for s in [-1,1]:
            strand('Placket',[(s*.087,.645,.252,.017),(s*.046,.932,.243,.015),(s*.035,1.211,.229,.017),
                              (s*.136,1.346,.148,.017)],trim)
            for i in range(3):bead('Brass button',(s*.099,.825+.142*i,.244),.026,GOLD,7,4)
            strand('Pocket',[(s*.172,.761,.229,.052,.018),(s*.204,.879,.194,.062,.022)],'c77637',6)
            strand('Pocket flap',[(s*.134,.886,.229,.018),(s*.258,.854,.163,.021)],edge,6)
        # Cross-body satchel, contrasting edge stitching and brass fastening.
        for s in [-1,1]:
            strand('Shoulder strap',[(-.273,1.365,.041*s,.045,.022),(-.183,1.265,.211*s,.045,.024),
                   (.033,1.023,.282*s,.045,.025),(.227,.85,.245*s,.045,.028),(.357,.758,.065*s,.054,.026)],SEPIA,6)
        roundform('Satchel',[(.508,.109,.112,.332,.056),(.531,.153,.129,.332,.056),
                             (.746,.144,.129,.332,.056),(.82,.112,.116,.332,.056)],OAK,10)
        bead('Flap',(.343,.735,.178),(.148,.084,.031),TAN,10,4)
        bead('Snap',(.349,.686,.215),.028,GOLD,7,4)
        teal,deep='2b979a','175c70'
        for i in range(2):
            strand('Scarf end',[(.074,1.388,.231,.075,.028),(.141,1.257,.239,.073,.03),
                   (.156,1.175,.26,.071,.028),(.122+i*.087,1.108+.093*i,.267,.023,.017)],teal if not i else deep)
        roundform('Ocean scarf',[(1.273,.134,.198,0,.038),(1.321,.262,.263,0,.039),
                     (1.413,.326,.295),(1.511,.291,.248),(1.535,.229,.204)],lambda i,j:[deep,teal,'51bdb0',deep][j],20)
        ribbon_bow(.13,1.361,-.269,.926,teal,deep)
        return
    if actor=='sage':
        main,wrap,shade='87c49f','73b699','548c7e'
        pleats('b9dc9d','a2c48a',WOOL,.469)
        roundform('Kimono',[(.916,.28,.213),(.994,.259,.193),(1.273,.316,.223),(1.399,.209,.147)],WOOL)
        for s in [-1,1]:
            strand('Mandarin collar',[(s*.143,1.414,.049,.052,.033),(s*.109,1.31,.201,.035,.017),
                   (-s*.112,1.073,.218-s*.011,.034,.016),(-s*.197,.983,.152,.026,.014)],LINEN,6)
            strand('Cardigan',[(s*.271,.67,.141,.099,.071),(s*.264,.793,.147,.091,.072),
                   (s*.238,1.103,.159,.077,.065),(s*.245,1.302,.153,.087,.077),(s*.169,1.415,.094,.058,.055)],
                   lambda i,j:shade if j==0 and i==3 else main if i in (0,1,7) else wrap)
            strand('Piping',[(s*.201,.685,.176,.014),(s*.168,.972,.189,.014),(s*.155,1.271,.211,.014),
                   (s*.149,1.413,.113,.011)],shade,5)
        roundform('Sash',[(.906,.295,.231),(.932,.286,.224),(.998,.271,.22),(1.021,.268,.222)],
                  lambda i,j:wrap if j==1 else shade)
        ribbon_bow(-.051,.974,.239,.531,'629879',shade)
        charm(-.054,.968,.274,.039,'petal',WOOL)
        charm(.214,1.241,.244,.048,'petal',LACE)
        return
    if actor=='star':
        pleats('e1a260','b57347','ffda91',.523)
        roundform('Puffed blouse',[(.925,.216,.181),(1.23,.262,.198),(1.325,.291,.193),(1.407,.171,.127)],WOOL)
        roundform('Pinafore',[(.937,.284,.229),(1.094,.289,.247),(1.216,.334,.242),(1.25,.337,.25)],
                  lambda i,j:'a96543' if j==2 else 'eab473')
        for s in [-1,1]:
            strand('Overall strap',[(s*.181,1.11,.21,.04,.025),(s*.21,1.312,.182,.042,.026),
                   (s*.233,1.358,.021,.041,.025),(s*.218,1.312,-.177,.044,.024),(s*.19,1.151,-.212,.041,.022)],OAK)
            bead('Rivet',(s*.188,1.189,.239),.029,GOLD,7,4)
        roundform('Waistband',[(.895,.313,.249),(.923,.31,.253),(.978,.299,.246)],
                  lambda i,j:'7b4437' if not j else OAK)
        ribbon_bow(0,.94,.259,.826,'a65b34','66332d')
        ribbon_bow(0,1.341,.241,.814,'ef5942','943338')
        ribbon_bow(0,.968,-.268,1.021,OAK,SEPIA)
        charm(0,1.327,.284,.031)
        return
    navy,plum,trim='304374','232950','758ac6'
    pleats(navy,plum,trim,.492)
    roundform('Smock',[(.911,.311,.225),(.989,.268,.211),(1.234,.31,.23),(1.362,.331,.193),
              (1.422,.156,.138)],lambda i,j:plum if not j else navy)
    for i in range(14):
        a=tau*i/14
        bead('Scalloped collar',(sin(a)*.26,1.369-cos(a)*.082,cos(a)*.204),(.077,.067,.066),LACE,7,4)
    roundform('Collar',[(1.322,.242,.196),(1.381,.307,.233),(1.434,.183,.158)],WHITE)
    for y in [1.038,1.131,1.212]:bead('Buttons',(0,y,.228),.021,GOLD,7,3)
    ribbon_bow(0,1.27,.256,.51,'5570b5',plum)
    charm(.0,1.27,.29,.037)


def costume():
    global part
    part='body'
    roundform('Neck',[(1.32,.15,.127),(1.457,.114,.115),(1.565,.117,.122)],lambda i,j:SKIN if not j else 'f3b392')
    roundform('Underlayer',[(.628,.281,.18),(.788,.299,.201),(.937,.231,.178)],
              '35455c' if actor=='hero' else '574057',12)
    coat()
    for s,side in [(-1,'R'),(1,'L')]:
        part='arm'+side
        def arm(name,rows,color):
            roundform(name,[(y,w,w*.961,x*s,z) for x,y,z,w in rows],color,12)
        arm('Sleeve',[(.426,.801,.048,.081),(.411,.905,.034,.102),(.396,1.023,.005,.108),
            (.343,1.173,.016,.092),(.321,1.281,.001,.113),(.29,1.347,0,.089),(.264,1.39,0,.036)],
            {'hero':'d98237','sage':'91cba2','star':WOOL,'tide':'344776'}[actor])
        arm('Cuff',[(.432,.789,.048,.086),(.426,.826,.043,.103),(.419,.896,.036,.106),(.416,.909,.036,.102)],
             lambda i,j:({'hero':'edbf6f','sage':'4d9375','star':'e3a977','tide':'d8e1ff'}[actor] if j!=1 else
                         {'hero':WOOL,'sage':'bddfb2','star':LACE,'tide':'232950'}[actor]))
        bead('Palm',(s*.449,.721,.059),(.067,.103,.071),SKIN,10,5,-s*.267)
        bead('Thumb',(s*.408,.725,.109),(.038,.059,.039),SKIN,7,4,-s*.403)
        part='leg'+side
        x=.166*s
        boot=actor=='hero'
        roundform('Leg',[(.107,.077,.084,x),(.26,.074,.081,x),(.453,.091,.098,x),(.659,.104,.112,x),
                       (.805,.112,.119,x)],SKIN,12)
        if boot:
            roundform('Rolled trouser',[(.24,.089,.098,x),(.263,.118,.125,x),(.339,.13,.125,x),(.361,.109,.118,x),
                       (.469,.134,.138,x),(.592,.146,.148,x),(.751,.151,.158,x)],
                       lambda i,j:['30445b','647487','23374a','3e4c69','30445b','354560'][j],12)
        else:
            roundform('Socks',[(.091,.082,.093,x),(.2,.079,.085,x),(.303,.092,.091,x),(.32,.087,.089,x),
                      (.338,.095,.096,x),(.359,.093,.096,x)],lambda i,j:LINEN if j==2 else WHITE,12)
        shoe={'hero':'aa5c39','sage':'3c6c55','star':'995039','tide':'29345d'}[actor]
        sole={'hero':'542636','sage':'253838','star':'502837','tide':'231f40'}[actor]
        roundform('Shoes',[(0,.105,.166,x,.052),(.029,.119,.189,x,.056),(.06,.123,.189,x,.056),
                  (.108,.12,.179,x,.052),(.145,.097,.128,x,.022),(.171,.089,.096,x)],
                  lambda i,j:sole if j<2 else shoe,14)
        if boot:
            roundform('Boot collar',[(.105,.096,.098,x),(.24,.104,.119,x),(.266,.112,.123,x),
                      (.284,.11,.119,x)],lambda i,j:shoe if j==0 else OAK,12)
            for i in range(3):
                strand('Laces',[(x-.051,.144+.041*i,.118,.009),(x,.143+.041*i,.138,.014),
                       (x+.051,.144+.041*i,.116,.009)],'f5b668',5)
        else:
            bead('Shoe opening',(x,.146,.095),(.079,.027,.071),LACE,10,4)
            strand('Mary Jane',[(x-.089,.138,.087,.022),(x-.056,.169,.086,.022),
                  (x+.04,.171,.086,.022),(x+.09,.142,.086,.022)],shoe,6)
            bead('Buckle',(x+.075*s,.157,.116),.019,GOLD,7,3)


def export():
    # Signed 16-bit arrays, delta coded with small variable-length integers.
    # Bakes only the seven moving parts. No Blender scene state or studio data.
    from base64 import b64encode
    import json

    def pack(seq):
        buf=bytearray()
        for val in seq:
            x=2*val if val>=0 else -2*val-1
            while x>=128:
                buf.append(128+(x&127))
                x>>=7
            buf.append(x)
        return b64encode(buf).decode('ascii')

    lines=['// Original Tidewatch characters. Regenerate via scripts/isle-characters.py.',
           '// Unit height with +Y up and +Z forward. Signed deltas are in 1/10000 units.',
           'const cast={']
    for key,(_,parts,PIVOTS) in models.items():
        lines.append(f'  {key}:{{')
        height=max(v.co.z+PIVOTS[k][1] for k,g in parts.items() for obj in g.children if obj.type=='MESH' for v in obj.data.vertices)
        def point(v):return tuple(round(c/height*10000) for c in v)
        tris=0
        for k,group in parts.items():
            verts={}
            paint=defaultdict(list)
            for obj in group.children:
                if obj.type!='MESH':continue
                geo=obj.data
                geo.calc_loop_triangles()
                def world(v):
                    return point((v.co.x+PIVOTS[k][0],v.co.z+PIVOTS[k][1],-v.co.y+PIVOTS[k][2]))
                ids=[]
                for v in geo.vertices:
                    p=world(v)
                    ids.append(verts.setdefault(p,len(verts)))
                for tri in geo.loop_triangles:
                    indices=[ids[n] for n in tri.vertices]
                    if len(set(indices))<3:continue
                    a,b,c=(Vector(world(geo.vertices[n])) for n in tri.vertices)
                    if not (b-a).cross(c-a).length_squared:continue
                    color=geo.materials[tri.material_index].name
                    paint['#'+color].extend(indices)
                    tris+=1
            nums=[len(verts)]
            last=(0,0,0)
            for p in verts:
                nums.extend(c-a for c,a in zip(p,last))
                last=p
            for values in paint.values():
                nums.append(len(values)//3)
                prev=0
                for i in values:
                    nums.append(i-prev)
                    prev=i
            lines.append(f'    {k}:['+json.dumps(point(PIVOTS[k]))+','+json.dumps(list(paint))+',')
            data=pack(nums)
            for i in range(0,len(data),160):
                lines.append("      '"+data[i:i+160]+("'+" if i+160<len(data) else "'],"))
        print(key,tris,'triangles',flush=True)
        lines.append('  },')
    lines.append('''};

// emit(part, pivot, a, b, c, colour). All positions are in bind coordinates.
export function character(name,emit){
  if(!Object.hasOwn(cast,name))throw Error('Unknown Tidewatch character');
  for(const [part,[axis,palette,blob]] of Object.entries(cast[name])){
    const bytes=atob(blob),pivot=axis.map(v=>v/10000),points=[];
    let offset=0,x=0,y=0,z=0;
    function read(){
      let code=0,shift=0,b;
      do{b=bytes.charCodeAt(offset++);code|=(b&127)<<shift;shift+=7;}while(b&128);
      return (code>>>1)^-(code&1);
    }
    const total=read();
    for(let i=0;i<total;i++)points.push([(x+=read())/10000,(y+=read())/10000,(z+=read())/10000]);
    for(const colour of palette){
      const n=read();let j=0;
      for(let i=0;i<n;i++)emit(part,pivot,points[j+=read()],points[j+=read()],points[j+=read()],colour);
    }
  }
}''')
    MODULE.write_text('\n'.join(lines)+'\n',encoding='utf8')
    print(MODULE.stat().st_size,'bytes',flush=True)


def studio():
    bpy.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.006))
    bpy.context.object.data.materials.append(material('a8d6d1'))
    scene.world=bpy.data.worlds.new('Cotton sky')
    scene.world.node_tree.nodes['Background'].inputs['Color'].default_value=(.38,.397,.51,1)
    for point,power,size,color in [((-3,-4.5,7),424,6,'ffe7cb'),((2,4,5),461,5,'fff2bf')]:
        bpy.ops.object.light_add(type='AREA',location=point)
        obj=bpy.context.object
        obj.data.energy=power
        obj.data.size=size
        obj.data.color=rgb(color)[:3]
        obj.rotation_euler=(Vector((0,0,1.3))-obj.location).to_track_quat('-Z','Y').to_euler()
    bpy.ops.object.camera_add(location=(0,-12,2.59))
    camera=bpy.context.object
    camera.data.type='ORTHO'
    camera.data.ortho_scale=7.235
    scene.camera=camera
    for i,(root,parts,_) in enumerate(models.values()):
        root.location.x=(i-1.5)*1.779
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            space=area.spaces.active
            space.region_3d.view_perspective='CAMERA'
            space.shading.color_type='MATERIAL'
            space.overlay.show_overlays=False
    bpy.ops.object.select_all(action='DESELECT')
    for name,angle,z in [('characters',0,2.57),('characters-side',pi*.49,3.6),
                         ('characters-back',pi*.96,3.75),('characters-town',-.38,9.1)]:
        camera.location.z=z
        camera.rotation_euler=(Vector((0,0,1.366))-camera.location).to_track_quat('-Z','Y').to_euler()
        for root,parts,_ in models.values():
            root.rotation_euler.z=angle
            parts['head'].rotation_euler.x=-.238 if name=='characters-town' else 0
        scene.render.filepath='//'+name+'.png'
        if not angle:bpy.ops.wm.save_as_mainfile(filepath=str(ART/'characters.blend'),compress=True)
        if '--no-render' not in sys.argv:bpy.ops.render.render(write_still=True)
        if '--front' in sys.argv:break


for who in PAL:
    start(who)
    face()
    haircut()
    costume()
export()
studio()
