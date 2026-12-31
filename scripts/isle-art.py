"""Original models for Tidewatch. Rebuild from the repository root with
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P scripts/isle-art.py

All colours are sRGB. Work in Blender's Z-up convention, looking along +Y.
Only the triangulated models travel to the game. The lighting and the little
studio floor stay in dist/isle-art/tidewatch.blend with the editable parts.
"""
from math import cos, sin, tau, pi
from pathlib import Path
import sys

import bpy
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'dist/isle-art'
MODULE = ROOT / 'plugin/workbenches/ema-friends/ui/isle/ornaments.js'
ART.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.resolution_percentage = 100
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'Standard'
scene.render.image_settings.file_format = 'PNG'
scene.render.resolution_x = 1536
scene.render.resolution_y = 880
bpy.context.preferences.filepaths.save_version = 0

milk, clay, coal = 'fff5d5', 'ee8b32', '40394b'
ink, rose, peach, red = '302838', 'e55d57', 'ff9a80', 'ce253b'
teal, brass, sun, cream = '23747a', 'cf7524', 'ffc547', 'ffeba3'
materials = {}
models = {}


def rgb(key):
    def linear(n):
        x = n / 255
        return x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4
    return tuple(linear(n) for n in bytes.fromhex(key)) + (1,)


def material(key):
    if key not in materials:
        mat = bpy.data.materials.new(key)
        mat.diffuse_color = rgb(key)
        mat.roughness = .84
        bsdf = mat.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Base Color'].default_value = rgb(key)
        bsdf.inputs['Roughness'].default_value = .84
        if key in ('ffe582', 'ffae37'):
            bsdf.inputs['Emission Color'].default_value = rgb(key)
            bsdf.inputs['Emission Strength'].default_value = .64
        materials[key] = mat
    return materials[key]


def group(key, label):
    global parent, transform
    coll = bpy.data.collections.new(label)
    scene.collection.children.link(coll)
    parent = bpy.data.objects.new(key, None)
    parent.empty_display_size = .1
    coll.objects.link(parent)
    transform = Matrix.Identity(4)
    models[key] = parent


def part(label, points, faces, colors):
    mesh = bpy.data.meshes.new(label)
    mesh.from_pydata([transform @ Vector(p) for p in points], [], faces)
    palette = dict.fromkeys(colors)
    for col in palette:
        palette[col] = len(mesh.materials)
        mesh.materials.append(material(col))
    for poly, col in zip(mesh.polygons, colors, strict=True):
        poly.material_index = palette[col]
    mesh.update()
    obj = bpy.data.objects.new(label, mesh)
    parent.users_collection[0].objects.link(obj)
    obj.parent = parent
    return obj


def loft(label, rings, color, caps=True):
    """Skin CCW rings with quads. A callback can paint each patch by hand."""
    n = len(rings[0])
    points = [p for ring in rings for p in ring]
    faces, colors = [], []
    for j in range(len(rings)-1):
        for i in range(n):
            a = j*n+i
            b = j*n+(i+1) % n
            faces.append((a, b, b+n, a+n))
            colors.append(color(i, j) if callable(color) else color)
    if caps:
        faces.extend([tuple(reversed(range(n))), tuple(range(len(points)-n, len(points)))])
        colors.extend((colors[0], colors[-1]))
    return part(label, points, faces, colors)


def spin(label, x, y, profile, color, n=12, phase=0):
    rings = []
    for z, rx, *other in profile:
        ry = other[0] if other else rx
        rings.append([(x+rx*cos(tau*i/n+phase), y+ry*sin(tau*i/n+phase), z) for i in range(n)])
    return loft(label, rings, color)


def roundel(label, center, radii, color, n=10, rows=5):
    x, y, z = center
    rx, ry, rz = radii
    steps = [pi * ((i+.35)/(rows+.7)-.5) for i in range(rows+1)]
    spin(label, x, y, [(z+rz*sin(a), rx*cos(a), ry*cos(a)) for a in steps], color, n)


def strand(label, points, sizes, color, n=5):
    path = list(map(Vector, points))
    rings = []
    for i, p in enumerate(path):
        t = (path[min(i+1,len(path)-1)]-path[max(i-1,0)]).normalized()
        if i == 0:
            v = t.orthogonal().normalized()
        u = v.cross(t).normalized()
        v = t.cross(u)
        r = sizes[i] if isinstance(sizes, list) else sizes
        rings.append([p+r*(u*cos(tau*k/n)+v*sin(tau*k/n)) for k in range(n)])
    loft(label, rings, color)


def ribbon(label, rows, color):
    points = [p for row in rows for p in row]
    faces = [(i, i+1, i+3, i+2) for i in range(0,len(points)-2,2)]
    part(label, points, faces, [color]*len(faces))


def calico():
    global transform
    group('cat','01   Haru • porch guardian')
    stripes = [ink, red, sun, rose, red]
    spin('Silk cushion',0,0,[(0,.45,.33),(.035,.51,.39),(.073,.54,.4),(.093,.54,.402),
          (.13,.52,.39),(.16,.44,.35)], lambda i,j: stripes[j], 16)
    spin('Ceramic body',0,0,[(.13,.29,.24),(.22,.37,.295),(.4,.365,.285),(.57,.315,.28),
         (.76,.255,.205)], lambda i,j: clay if i in (3,4,5) else coal if i in (0,1,8) else milk, 14)
    strand('Hook tail',[(.18,.16,.23),(.4,.18,.22),(.565,.16,.3),(.614,.13,.43),
           (.57,.07,.53),(.48,.05,.555),(.45,.04,.51)], [.108,.104,.095,.082,.078,.07,.035],
           lambda i,j: (milk,clay,clay,coal,coal,milk)[j],7)
    for s in (-1,1):
        roundel('Hind paw',(s*.225,-.172,.235),(.158,.178,.105),milk,8,4)
        for d in (-.04,.04):
            strand('Toe',[(s*.225+d,-.341,.225),(s*.225+d,-.326,.267)],.009,peach,4)
    spin('Lucky bib',0,-.018,[(.57,.312,.285),(.598,.342,.298),(.688,.335,.298),(.72,.272,.231)],
         lambda i,j:(red,rose,red)[j],14)
    # The broad grin tilts towards the overhead game camera.
    transform = Matrix.Translation((0,-.028,.99)) @ Matrix.Rotation(-.32,4,'X')
    def patches(i,j):
        if i in (1,2,3,4) and j < 4 or i in (6,7,8,9,10,11) and j>=4: return coal
        if i in (17,18,19,0) and j>=4 or i in (5,6) and j<=2: return clay
        return milk
    spin('Haru',0,0,[(-.314,.2,.155),(-.26,.325,.263),(-.16,.432,.325),(-.03,.455,.358),
         (.1,.423,.345),(.208,.337,.283),(.268,.219,.186),(.28,.093,.083)],patches,20)
    for s in (-1,1):
        c = clay if s>0 else coal
        rings=[]
        for z, cx, w, d in ((.09,.268,.16,.145),(.22,.304,.12,.112),(.375,.365,.04,.044),(.4,.378,.015,.025)):
            rings.append([(s*cx+w*cos(tau*i/7),-.014+d*sin(tau*i/7),z) for i in range(7)])
        loft('Calico ear',rings,c)
        def wing(tri):
            return [(s*x,y,z) for x,y,z in tri[::s]]
        part('Inside ear',wing([(.216,-.151,.158),(.386,-.143,.158),(.361,-.092,.351)]),[(0,1,2)],[rose])
        def mirror(pts):return [(s*x,y,z) for x,y,z in pts]
        strand('Happy eye',mirror([(.075,-.349,.021),(.11,-.348,.058),(.159,-.334,.072),
                  (.207,-.312,.055),(.236,-.29,.024)]),[.009,.019,.022,.019,.008],ink)
        roundel('Peachy cheek',(s*.253,-.291,-.044),(.073,.021,.037),peach,8,3)
        strand('Whisker',mirror([(.297,-.267,.006),(.381,-.205,.018),(.445,-.158,.052)]),[.011,.009,.002],ink,4)
        strand('Whisker',mirror([(.295,-.251,-.072),(.374,-.2,-.087),(.457,-.14,-.11)]),[.011,.009,.002],ink,4)
        strand('Smile',mirror([(0,-.362,-.071),(.032,-.356,-.097),(.069,-.352,-.098),
                    (.107,-.343,-.071)]),[.01,.011,.012,.006],ink,4)
    roundel('Nose',(0,-.363,-.04),(.041,.025,.031),rose,7,3)
    strand('Smile',[(0,-.363,-.04),(0,-.362,-.078)],.01,ink,5)
    transform = Matrix.Identity(4)
    strand('Raised arm',[(-.268,-.117,.39),(-.396,-.17,.499),(-.487,-.152,.7),(-.5,-.141,.857)],
           [.106,.11,.09,.087],lambda i,j:clay if j==1 else milk,8)
    roundel('Beckoning paw',(-.5,-.189,.885),(.117,.119,.133),milk,9,4)
    for d in (-.04,.04):
        strand('Toe',[(-.5+d,-.294,.854),(-.5+d,-.285,.935)],.011,peach,4)
    roundel('Golden koban',(.141,-.294,.386),(.175,.065,.205),brass,11,5)
    roundel('Coin face',(.141,-.322,.386),(.15,.048,.18),sun,11,5)
    for z in (.278,.322,.445,.49):
        strand('Embossed lines',[(.068,-.367,z),(.208,-.367,z)],.011,brass,4)
    roundel('Inlaid jade',(.141,-.37,.382),(.047,.012,.038),teal,8,3)
    roundel('Holding paw',(.28,-.302,.499),(.119,.1,.13),milk,9,4)
    roundel('Brass bell',(-.058,-.338,.604),(.084,.08,.082),sun,9,4)
    strand('Bell slit',[(-.108,-.397,.606),(-.058,-.42,.606),(-.007,-.397,.606)],.01,brass,5)
    roundel('Bell slit',(-.058,-.41,.579),(.019,.015,.018),ink,6,3)


def lantern():
    group('lamp','02   Moss garden • stone lantern')
    dark,rock,ash,light = '444b56','67717b','9a9a91','c3baa1'
    moss,tip = '67834b','a1b858'
    def masonry(label, profile, colors, n=8):
        spin(label,0,0,profile,lambda i,j:colors[j],n,pi/n)
    masonry('Octagonal footing',[(0,.348),(.084,.346),(.13,.31),(.161,.264),(.183,.26),
        (.239,.188),(.287,.17),(.316,.154)], [rock,ash,light,dark,ash,rock,dark])
    masonry('Waisted shaft',[(.306,.16),(.365,.147),(.702,.111),(.785,.143),(.82,.174),
        (.843,.176),(.872,.165)],[ash,ash,rock,ash,light,rock])
    masonry('Hearth',[(.862,.164),(.907,.255),(.979,.303),(1,.356),(1.069,.365),(1.115,.332),
        (1.115,.289),(1.162,.273)],[dark,rock,ash,rock,light,ash,dark])
    masonry('Firebox',[(1.15,.288),(1.195,.301),(1.417,.3),(1.464,.297)],
            ['fa852d','ffe582','ffae37'],4)
    for s in (-1,1):
        for t in (-1,1):
            spin('Pillar',.206*s,.206*t,[(1.145,.055),(1.206,.044),(1.427,.046),
                 (1.463,.052)],rock,4,pi/4)
        for j in range(2):
            def side(x,z):return (.223*s,x,z) if j else (x,.223*s,z)
            strand('Lattice',[side(0,1.15),side(0,1.455)],.016,dark,4)
            strand('Lattice',[side(-.2,1.306),side(.2,1.306)],.017,dark,4)
    masonry('Lintel',[(1.44,.342),(1.49,.381),(1.521,.369)],[rock,ash],4)
    # A pagoda roof with kicked-up corners and a carved bead on the ridge.
    profile = [(1.511,.279,0),(1.545,.494,.042),(1.576,.528,.052),
               (1.596,.523,.052),(1.603,.458,.038),(1.634,.344,.014),
               (1.694,.227,.006),(1.779,.133,0),(1.8,.114,0)]
    border = [(-1,-1),(-.48,-1),(0,-1),(.48,-1),(1,-1),(1,-.48),(1,0),(1,.48),
              (1,1),(.48,1),(0,1),(-.48,1),(-1,1),(-1,.48),(-1,0),(-1,-.48)]
    def roof(x,y,row):
        z,rise,curve=profile[row]
        return (rise*x*.81,rise*y*.81,z+curve*(x*y)**2)
    loft('Upswept eaves',[[roof(x,y,k) for x,y in border] for k in range(len(profile))],
         lambda i,j: [dark,rock,ash,light,ash,rock,rock,ash][j])
    for i in range(0,16,4):
        a,b = border[i]
        strand('Roof hip',[roof(a,b,j) for j in range(3,8)],[.019,.021,.02,.017,.011],ash)
    masonry('Lotus finial',[(1.794,.113),(1.825,.131),(1.847,.131),(1.872,.091),
          (1.948,.12),(1.992,.101),(2.04,.043),(2.097,.009)],
          [rock,ash,dark,ash,light,ash,ash])
    for i,(x,y,z,r) in enumerate([(-.236,-.302,1.659,.085),(-.145,-.325,1.63,.056),(-.303,-.264,1.653,.056),
           (.27,.277,1.64,.106),(.319,.201,1.651,.052),(-.182,-.186,.13,.087),(-.243,-.128,.12,.079),
           (.214,.21,.124,.089),(.176,-.082,1.105,.078)]):
        roundel('Moss',(x,y,z),(r,r*.93,r*.54),tip if i%3==1 else moss,6,2)


def carp():
    group('koi','03   May breeze • koinobori')
    wood,woodlight,cord='98513d','d48549','ffe7ad'
    spin('Socket',0,0,[(0,.215),(.082,.213),(.177,.124),(.369,.119),(.4,.089)],
         lambda i,j:['6a5c5c','a49279','807371','aeac93'][j],8)
    spin('Cedar mast',0,0,[(.317,.057),(4.45,.03)],lambda i,j:woodlight if i%3==1 else wood,8)
    for h in (.42,.585,1.68,2.328,3.19,4.082,4.3):
        spin('Binding',0,0,[(h,.065),(h+.061,.065)],brass if h>3 else red,8)
    roundel('Sun ball',(0,0,4.49),(.12,.12,.14),sun)
    for i,col in enumerate(('088eae','f14b55','ffc534','7cba63','7b608e')):
        rows=[]
        for j in range(9):
            t=j/8
            x=.034+(1.44+i*.061)*t
            y=t*(-.04*i+.102*sin(7*t+i*.285))
            z=4.335+t*(.23-.057*i)+.065*t*sin(6*t-.6*i)
            rows.append(((x,y-.015,z+.027),(x,y+.015,z-.031)))
        ribbon('Five colours',rows,col)
    # Radii along the billowing windsock. The open ends of the cloth are real.
    profile = [(0,.117),(.021,.123),(.049,.124),(.116,.132),(.225,.147),(.26,.153),(.35,.152),
               (.448,.133),(.55,.11),(.65,.086),(.755,.054),(.81,.043),(.865,.072),(.94,.114)]
    def fish(z0,length,phase,colors):
        base,shadow,shine,fin=colors
        n=12
        def pos(t,y,z):
            yy=.066*sin(t*6+phase)+t*.062
            zz=-t*.159 +.073*sin(t*6.9+phase)-.035
            return (.277+t*length,(yy+y)*length,z0+(zz+z)*length)
        for sign in (-1,1):
            strand('Halyard',[(0,0,z0+.131),pos(0,0,sign*.112)],.009,cord,4)
        def ring(t,r):
            edge=t==profile[-1][0]
            return [pos(t+(.076*abs(sin(a))-.036 if edge else 0),cos(a)*r*.76,sin(a)*r)
                    for a in (tau*i/n for i in range(n))]
        def pattern(i,j):
            if j==0:return sun
            if j==1:return milk
            if j in (2,3):return base
            if j==4:return cream
            if j>=11:return fin if i in (0,5,6,11) else shine if i%3 else base
            if i in (2,3):return shadow
            if i in (8,9):return cream
            return (base,shine,base,shadow)[(2*i+j)%4]
        loft('Carp sleeve',[ring(*s) for s in profile],pattern,False)
        for s in (-1,1):
            # Stagger the scale discs, clipped like curved brush strokes.
            for k in range(5,10):
                t,r=profile[k]
                for a in (-.54,.08,.69) if k%2 else (-.25,.38):
                    rows=[]
                    for v in range(5):
                        angle=a+(v-2)*.142
                        u=t+sin(v*pi/4)*.041
                        rr=r+(profile[k+1][1]-r)*(u-t)/(profile[k+1][0]-t)+.003
                        rows.append(tuple(pos(u+d,s*rr*.76*cos(angle),rr*sin(angle)) for d in (0,.011)))
                    ribbon('Scales',rows,cream if k%2 else shine)
            cx=.128
            def dot(u,v,r,depth,col):
                pt=pos(u,s*depth,v)
                roundel('Eye',pt,(r*length,.019*length,r*length),col,9,3)
            dot(cx,.022,.077,.095,milk)
            dot(cx-.006,.021,.058,.11,sun)
            dot(cx-.01,.022,.045,.12,ink)
            dot(cx-.023,.041,.014,.13,milk)
            ribbon('Pectoral fin',[(pos(.254,s*.097,-.018),pos(.251,s*.09,-.072)),
                   (pos(.352,s*.158,-.087),pos(.323,s*.139,-.115)),
                   (pos(.417,s*.183,-.135),pos(.365,s*.167,-.142))],fin)
        ribbon('Dorsal fin',[(pos(.334,0,.141),pos(.404,0,.208)),
               (pos(.475,0,.121),pos(.519,0,.152)),(pos(.56,0,.1),pos(.587,0,.113))],shine)
    fish(3.806,2.27,.06,('195785','1f365d','2c9cb8','d34938'))
    fish(2.966,1.874,-.15,('e54240','aa2947','ff7652','f2a736'))
    fish(2.192,1.48,.25,('28ac9e','19728b','8ed465','f79831'))


def export():
    # Quantise after conversion to Y-up. Reuse indices along seams and between
    # adjacent patches. Each material has a separate list of triangle indices.
    lines = ['// Generated by scripts/isle-art.py. Unit height, Y up, front +Z.',
             '// Original Tidewatch meshes. All offsets are 1/10000 of the requested height.',
             'const shapes = {']
    for name, model in models.items():
        verts = {}
        batches = {}
        height = max(v.co.z for obj in model.children for v in obj.data.vertices)
        for obj in model.children:
            mesh = obj.data
            mesh.calc_loop_triangles()
            ids = []
            for v in mesh.vertices:
                p = tuple(round(a*10000/height) for a in (v.co.x,v.co.z,-v.co.y))
                ids.append(verts.setdefault(p,len(verts)))
            for f in mesh.loop_triangles:
                abc = [ids[i] for i in f.vertices]
                if len(set(abc))==3:
                    col = mesh.materials[f.material_index].name
                    batches.setdefault('#'+col,[]).extend(abc)
        print(name,len(verts),'vertices,',sum(map(len,batches.values()))//3,'triangles')
        lines.append('  '+name+': [')
        lines.append('    [')
        def chunk(nums):
            for j in range(0,len(nums),27):
                lines.append('      '+','.join(map(str,nums[j:j+27]))+',')
        chunk([x for p in verts for x in p])
        lines.append('    ], {')
        for key, values in batches.items():
            lines.append(f"    '{key}': [")
            chunk(values)
            lines.append('    ],')
        lines.append('  }],')
    lines.append('''};

export function ornament(paint,name,x,y,z,height,yaw=0){
  const [xyz,batches]=shapes[name];
  const k=height/10000, c=Math.cos(yaw)*k, s=Math.sin(yaw)*k, points=[];
  for(let i=0;i<xyz.length;i+=3){
    const dx=xyz[i], dz=xyz[i+2];
    points.push([x+c*dx+s*dz,y+xyz[i+1]*k,z+c*dz-s*dx]);
  }
  for(const [color,ids] of Object.entries(batches)){
    for(let i=0;i<ids.length;i+=3)paint.tri(points[ids[i]],points[ids[i+1]],points[ids[i+2]],color);
  }
}''')
    MODULE.write_text('\n'.join(lines)+'\n',encoding='utf8')
    print('Mesh module',MODULE.stat().st_size,'bytes')


def studio():
    # A layout for inspecting the models. The game instantiates each independently.
    def arrange(key,location,rotation,scale):
        obj=models[key]
        obj.location=location
        obj.scale=(scale,)*3
        obj.rotation_euler.z=rotation
    arrange('cat',(-2.32,-.24,0),.39,1.91)
    arrange('lamp',(-.05,1.02,0),-.16,1.47)
    arrange('koi',(1.75,-.31,0),.18,1)
    bpy.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.006))
    bpy.context.object.data.materials.append(material('b5d3c5'))
    scene.world=bpy.data.worlds.new('Haze')
    scene.world.color=(.51,.625,.792)
    scene.world.node_tree.nodes['Background'].inputs['Color'].default_value=(.51,.625,.792,1)
    target=Vector((.5,0,1.97))
    for point,power,size,color in [((-4,-4,7),510,5,'ffdea9'),((3,4,5),320,5,'fff2bf')]:
        bpy.ops.object.light_add(type='AREA',location=point)
        obj=bpy.context.object
        obj.data.energy=power
        obj.data.size=size
        obj.data.color=rgb(color)[:3]
        obj.rotation_euler=(target-obj.location).to_track_quat('-Z','Y').to_euler()
    bpy.ops.object.camera_add(location=(4,-16,8))
    camera=bpy.context.object
    camera.rotation_euler=(target-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.type='ORTHO'
    camera.data.ortho_scale=9.93
    scene.camera=camera
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            space=area.spaces.active
            space.region_3d.view_perspective='CAMERA'
            space.shading.color_type='MATERIAL'
            space.overlay.show_overlays=False
    bpy.ops.object.select_all(action='DESELECT')
    scene.render.filepath='//preview.png'
    bpy.ops.wm.save_as_mainfile(filepath=str(ART/'tidewatch.blend'),compress=True)
    if '--skip-preview' not in sys.argv:
        bpy.ops.render.render(write_still=True)


calico()
lantern()
carp()
export()
studio()
