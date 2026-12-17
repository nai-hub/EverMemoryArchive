# A fixed 2:2:0.75 dimetric view. Coordinates are in 12x12 floor-cell space.
# The back corner is (0,0). Depth increases toward the open front corner.
extends RefCounted
const ORIGIN := Vector2(240,90)
const STEP := Vector2(18,6.75)
const CENTER := Vector2(240,178)
# For floor objects: cell centre, then 1 for the left wall or -1 for the right.
# Tabletop objects store their parent and an offset along/across its top in model units.
const LAYOUT = {
	"living": {
		"piano":[1.65,8.55,1], "sofa":[7.2,1.6,-1], "floor_lamp":[10.4,1.3,-1],
		"plant":[1.1,4.3,1], "shelf":[2.1,0.85,-1], "table":[8.35,5.38,-1],
		"whale":["sofa",23,2], "tree":[10.9,5.1,-1]},
	"bedroom": {
		"desk":[1.45,6.1,1], "desk_lamp":["desk",32,-3], "book":["desk",1,0],
		"journal":["desk",-30,1], "bed":[8.7,2.4,-1], "whale":["bed",5,-15],
		"telescope":[1.8,10.3,1], "plant":[10.8,6.3,-1], "shelf":[2.45,0.9,-1]},
	"kitchen": {
		"counter":[7.4,1.4,-1], "plant":[1.3,8.9,1], "shelf":[1.05,2.2,1],
		"table":[6.3,6.6,1], "tea":["table",17,0], "plate":["table",-19,3], "tree":[10.6,4.6,-1]},
	"garden": {
		"swing":[1.6,6.8,1], "chime":[4.4,1,-1],
		"chair":[8.1,2.4,-1], "plant":[10.85,5.45,-1], "tree":[2,10,-1]}}
# Screen-space foot centre and the two ground dimensions in floor cells.
# Dressing has depth and collision, but never invents a new interaction.
const DRESSING = {
	"living":[["bench",144,174,0.85,1.42],["trunks",229,117,1.15,1.1],["hydrangea",94,189,1.0,1.0]],
	"bedroom":[["chair",194,166,1.0,1.0],["nightstand",298,128,1.08,1.08]],
	"kitchen":[],
	"garden":[["hydrangea",198,118,1.0,1.0],["hydrangea",276,121,1.0,1.0],["hydrangea",410,189,1.0,1.0]]}

var art: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://art/axon/index.json"))
var seats: Dictionary = {}
var desk_chair: Vector2
var book_at: Vector2
var h
var elements: Array=[]
var barriers: Array[Rect2]=[]
var approaches: Dictionary={}
var lighting:=Vector2(240,105)
var pointer:=Vector2(-1,-1)

func _init(parent): h=weakref(parent)
func project(a:float,b:float):return ORIGIN+Vector2(a-b,a+b)*STEP
func floor_uv(screen:Vector2) -> Vector2:
	var d=(screen-ORIGIN)/STEP
	return Vector2(d.y+d.x,d.y-d.x)*0.5
func blocked(p:Vector2) -> bool:
	var uv=floor_uv(p)
	if minf(uv.x,uv.y)<0.5 or maxf(uv.x,uv.y)>11.5:return true
	for r in barriers:
		if r.has_point(uv):return true
	return false
var reachable: Dictionary = {}

# Four-connected flood fill matches the pathfinder's no-corner-cutting rule.
func collect_reachable():
	reachable.clear()
	var first=Vector2(228,216)
	assert(not blocked(first))
	var stack=[first]
	reachable[first]=true
	while stack:
		var p=stack.pop_back()
		for delta in [Vector2.LEFT,Vector2.RIGHT,Vector2.UP,Vector2.DOWN]:
			var q=p+4*delta
			if q.x<40 or q.x>440 or q.y<96 or q.y>248:continue
			if not reachable.has(q) and not blocked(q):
				reachable[q]=true
				stack.append(q)

func free_point(raw:Vector2,unique:=false) -> Vector2:
	var best:=INF
	var dest:=CENTER
	for p in reachable:
		var cost=p.distance_squared_to(raw)
		if cost<best and (not unique or not approaches.values().has(p)):
			best=cost
			dest=p
	return dest

func arrange(key):
	var home=h.get_ref()
	elements.clear();barriers.clear();approaches.clear();seats.clear()
	lighting=Vector2(240,105)
	for id in LAYOUT[key]:
		var spec=LAYOUT[key][id]
		var child=typeof(spec[0])==TYPE_STRING
		var a=LAYOUT[key][spec[0]] if child else spec
		var base=project(a[0],a[1]).round()
		var sprite="coffee" if key=="living" and id=="table" else id
		var meta=art[sprite]
		var flip=a[2]==1
		var offset=Vector2.ZERO
		if child:
			var parent=art[spec[0]]
			var top=parent.get("surface",parent.get("seat",0))
			offset=Vector2((spec[1]-spec[2])*-a[2],(spec[1]+spec[2])*0.375-top).round()
		elif id=="chime":offset.y=-44
		else:
			var extent=Vector2(meta.footprint[0],meta.footprint[1])
			if flip:extent=Vector2(extent.y,extent.x)
			var reach=extent/36.0 + Vector2(0.18,0.18)
			barriers.append(Rect2(Vector2(a[0],a[1])-reach,reach*2))
			if meta.has("seat") or id=="bed":
				var height=meta.get("seat",meta.get("surface",0))
				seats[id]=base+Vector2(3*a[2],16-height)
		var texture=home.tex("axon/"+sprite)
		var unit=1.0/meta.texelsPerUnit
		var tr=Transform2D((Vector2.LEFT if flip else Vector2.RIGHT)*unit,Vector2.DOWN*unit,base+offset)
		if id=="book":book_at=tr.origin-Vector2(0,3)
		var pivot=Vector2(meta.pivot[0],meta.pivot[1])
		var depth=base.y
		if meta.has("bulb"): lighting=tr*(Vector2(meta.bulb[0],meta.bulb[1])/unit)
		elements.append({"id":id,"name":sprite,"at":base,"depth":depth,"tr":tr,"texture":texture,"mask":texture.get_image(),
			"pivot":pivot,"child":child,"offset":offset,"direction":a[2]})
	for detail in DRESSING[key]:
		var at=Vector2(detail[1],detail[2])
		if detail[0]=="chair":desk_chair=at
		var extent=Vector2(detail[3],detail[4])
		barriers.append(Rect2(floor_uv(at)-extent/2,extent))
		var texture=home.tex("scene/"+detail[0])
		elements.append({"id":"_"+detail[0],"at":at,"depth":at.y,"texture":texture,
			"child":false,"dressing":true,"name":detail[0]})
	collect_reachable()
	elements.sort_custom(func(a,b):return a.depth < b.depth or (a.depth == b.depth and not a.child and b.child))
	for item in elements:
		if home.find_prop(item.id):
			var offset=Vector2(item.direction*12+item.offset.x*0.65,17)
			approaches[item.id]=free_point(item.at+offset,true)

func hit(p):
	var home=h.get_ref()
	for i in range(elements.size()-1,-1,-1):
		var item=elements[i]
		if not home.find_prop(item.id):continue
		var q=(item.tr.affine_inverse()*p+item.pivot).floor()
		var size=item.texture.get_size()
		if not Rect2(Vector2.ZERO,size).has_point(q):continue
		# Sample a small cross so thin legs and strings stay easy to click.
		for delta in [Vector2.ZERO,Vector2.UP*4,Vector2.DOWN*4,Vector2.LEFT*4,Vector2.RIGHT*4]:
			var v=q+delta
			if Rect2(Vector2.ZERO,size).has_point(v) and item.mask.get_pixel(int(v.x),int(v.y)).a>0.5:return item.id
	return ""

func quad(a,b,c,d,color):
	h.get_ref().draw_colored_polygon(PackedVector2Array([a,b,c,d]),color)
func diamond(x,y,w,d,color):
	quad(project(x,y),project(x+w,y),project(x+w,y+d),project(x,y+d),color)
# Scene textures are authored at two texels per logical unit. The origin of
# the floor stays unchanged so navigation and the front view share input code.
func layer(key:String, top_left:Vector2, tint:Color):
	var home=h.get_ref()
	var texture=home.tex("scene/"+key)
	home.draw_texture_rect(texture,Rect2(top_left,texture.get_size()*0.5),false,tint)

func pool(at:Vector2, radius:Vector2, tint:Color, soft:=true):
	var home=h.get_ref()
	var texture=home.tex("scene/falloff" if soft else "scene/occlusion")
	home.draw_texture_rect(texture,Rect2(at-radius,radius*2),false,tint)

func balcony(tint:Color,t:float):
	var home=h.get_ref()
	for side in [-1,1]:
		var edge=project(12,0) if side==1 else project(0,12)
		for i in range(25):
			var foot=ORIGIN.lerp(edge,i/24.0)
			var width=5 if i%6==0 else 2
			home.draw_line(foot,foot-Vector2(0,33),Color('593443')*tint,width+1)
			home.draw_line(foot,foot-Vector2(0,33),Color('f0ae72')*tint,width-1)
		for z in [5,32]:
			var lift=Vector2(0,z)
			home.draw_line(ORIGIN-lift,edge-lift,Color('623944')*tint,6)
			home.draw_line(ORIGIN-lift,edge-lift,Color('eda369')*tint,3)
		var last=ORIGIN-Vector2(0,111)
		for i in range(1,19):
			var link=ORIGIN.lerp(edge,i/18.0)-Vector2(0,111-20*sin(PI*i/18))
			home.draw_line(last,link,Color('3b3842')*tint,0.9)
			if i%2==1:
				var bulb=link+Vector2(0,3)
				home.draw_circle(bulb,2,Color('ffe199'))
				pool(bulb,Vector2(11,11),Color('ffc75f92'))
			last=link
		for i in range(25):
			var x=fposmod(i*31+t*4,198)
			var p=Vector2(240+side*x,83+i*17%40)
			home.draw_line(p,p+Vector2(6,0),Color(1,1,0.87,(1+sin(i+t*2))*.27)*tint,0.7)

func draw_room():
	var home=h.get_ref()
	var tint=home.TINT[home.phase]
	if home.rain:tint*=Color('bdccdd')
	var outdoors=home.room=="garden"
	var lit=home.lamps[home.room]
	var t=home.clock
	var sun=home.phase!="night" and not home.rain
	var rim=Color('48323c')*tint
	var origin=Vector2(0,-37)
	layer('terrace' if outdoors else 'bay',origin,tint)
	if outdoors:
		balcony(tint,t)
	else:
		layer('walls_'+home.room,origin,tint)
		# The brass pendant is suspended from the centre ridge.
		var bulb=Vector2(240,2)
		home.draw_line(Vector2(240,-31),bulb,Color('47303d')*tint,1.5)
		pool(bulb,Vector2(41,43),Color('ffd87eb0') if lit else Color('ffeeba44'))
		home.draw_circle(bulb,4,Color('fff0af') if lit else Color('ffe0ae')*tint)
		quad(bulb+Vector2(-4,-7),bulb+Vector2(4,-7),bulb+Vector2(10,0),bulb+Vector2(-10,0),Color('276461')*tint)
		home.draw_line(bulb+Vector2(-10,0),bulb+Vector2(10,0),Color('ffc66c'),1)
		layer('fern',Vector2(37,39),tint)
	if home.rain:
		for i in range(72):
			var x=24+i*43%432 if outdoors else 108+i*43%62
			var y=-35+fposmod(t*91+i*13,150) if outdoors else 0.375*(240-x)-6+fposmod(t*91+i*13,54)
			home.draw_line(Vector2(x,y),Vector2(x-1,y+5),Color('eaf7ff95'),0.65)
	pool(Vector2(240,196),Vector2(216,92),Color('130f2ac0'),false)
	var material='deck' if outdoors else 'tile' if home.room=='kitchen' else 'oak'
	layer(material,Vector2(20,90),tint)
	if not outdoors:
		var rug={'living':'compass','bedroom':'whale','kitchen':'kilim'}[home.room]
		var center={'living':Vector2(248,182),'bedroom':Vector2(224,186),'kitchen':Vector2(235,182)}[home.room]
		var size=home.tex('scene/'+rug).get_size()*0.5
		layer(rug,center-size*0.5+Vector2(0,1.5),Color('704537')*tint)
		layer(rug,center-size*0.5,tint)
		if sun:layer('sun_'+home.room,Vector2(24,90),tint)
	if lit:pool(lighting,Vector2(140,115),Color('ffcc7e60'))
	if not home.observing and not home.hover and reachable.has(pointer.snapped(Vector2(4,4))):
		var cell=floor_uv(pointer).floor()
		diamond(cell.x,cell.y,1,1,Color('fff9bd55'))
	# Contact shadows are soft, narrow at the feet, with a longer penumbra away from the window.
	for item in elements:
		if item.child or item.id=='chime':continue
		var span=item.texture.get_width()*0.25
		pool(item.at+Vector2(6,4),Vector2(span*1.45,span*.5),Color('46243b99'),false)
		pool(item.at,Vector2(span,span*.31),Color('27152a84'),false)
	var drawn=false
	var actor_y=home.pos.y
	var seat=home.current
	if home.observed_pose=="sleeping":seat="bed"
	if home.observed_pose=="resting":seat="chair"
	if seats.has(seat):
		var a=LAYOUT[home.room][seat]
		actor_y=project(a[0],a[1]).round().y
	var at_desk=home.desk.in_scene()
	if at_desk:actor_y=desk_chair.y
	var playing=home.current=='piano'
	if playing:actor_y=174
	for item in elements:
		var id=item.id
		if item.depth>actor_y and not drawn:
			home.guest(tint); drawn=true
		if item.has("dressing"):
			var size=item.texture.get_size()*0.5
			var corner=item.at-Vector2(size.x/2,size.y-5)
			if id=="_chair":
				home.desk.draw_chair(tint,false)
				if not at_desk:home.desk.draw_chair(tint,true)
			else:layer(item.name,corner,tint)
			continue
		if id=="book" and home.desk.book_lifted():continue
		var tr:Transform2D=item.tr
		if id=='chime':
			var hook=tr.origin-Vector2(0,53)
			tr.origin.x+=round(sin(t*3)*2)
			home.draw_line(hook,tr.origin-Vector2(0,32),rim)
		if id=='whale' and home.current=='whale' and t-home.since<2.5:
			tr.origin.y-=round(abs(sin((t-home.since)*5))*4)
		var color=tint
		if lit:color=tint.lerp(Color('ffe7bb'),0.80*clampf(1-tr.origin.distance_to(lighting)/138,0,1))
		if id in [home.hover,home.goal]:color=color.lightened(0.14)
		var texture=item.texture
		if lit and id in ['desk_lamp','floor_lamp']:
			texture=home.tex("axon/"+id+"_on");color=Color.WHITE
		home.draw_set_transform_matrix(tr)
		if id=="desk":
			home.draw_texture(home.tex("study/desktop"),-item.pivot,color)
			home.draw_texture(home.tex("study/apron"),-item.pivot,color)
		else:home.draw_texture(texture,-item.pivot,color)
		home.draw_set_transform_matrix(Transform2D.IDENTITY)
		if id=="tea" and home.tea:
			for i in range(3):home.draw_circle(tr.origin+Vector2(sin(t*4+i)*2,-20-fposmod(t*9+i*4,13)),1.5,Color('fff6dabc'))
	if not drawn:home.guest(tint)
	if at_desk:home.desk.draw_chair(tint,true)
	if lit:
		pool(lighting,Vector2(77,70),Color('ffbc5390'))
		pool(lighting,Vector2(28,28),Color('ffec9fcc'))
	if sun:
		for i in range(18):
			var p=Vector2(106+i*9+sin(t+i)*3,68+fposmod(i*29-t*4,112))
			home.draw_circle(p,0.7,Color(1,1,.88,.36+.32*cos(t+i)))
