# Local rehearsal only. The bookmark is a user choice, independent of animation time.
extends RefCounted

const STORY = [
	"退潮时，澄夏在礁石间捡到一只玻璃瓶。瓶里装着半张画了星星的海图。",
	"她把海图举到灯下。纸上浮出一行小字，约她明晚去旧灯塔，记得带一支蓝铅笔。",
	"灯塔下等着她的是个小女孩。她摊开另一半海图，指着空白的海面说，『这里，留给你画。』"
]
const DURATION = {"turn":0.32, "reach":0.48, "sit":0.52, "return":0.44, "rise":0.48}
const CAPTION = {"turn":"转向书桌", "reach":"拿起短篇集", "sit":"在书桌前坐下", "return":"放回短篇集", "rise":"从桌边起身"}
const PAGE_TIME = 0.55
const PAGE_INTERVAL = 4.8
var stage := "idle"
var bookmark := 0
var elapsed := 0.0
var page_time := -1.0
var pending_page := false
var exit_to: Vector2
var exit_id := ""
var move_after := false
var return_start := Vector2.ZERO
var exit_seat := 0.0
var rise_start := Vector2.ZERO
var grip_start := 1.0
var h
var rig: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://art/study/index.json"))

func _init(home): h=weakref(home)

func reset(clear_bookmark := false):
	stage="idle"
	elapsed=0.0
	page_time=-1.0
	pending_page=false
	move_after=false
	exit_id=""
	if clear_bookmark:bookmark=0

func dark() -> bool:
	var home=h.get_ref()
	return home.phase=="night" and not home.lamps.bedroom

func seated() -> bool:
	return stage in ["reading","paused"]

func performing() -> bool:
	return stage not in ["idle","approach"]

func leaving() -> bool:
	return stage in ["return","rise"]

func view() -> Dictionary:
	return {"stage":stage,"bookmark":bookmark,"total":STORY.size(),"turning":page_time>=0,
		"dark":dark(),"passage":STORY[bookmark-1] if stage=="reading" else ""}

func change(next:String):
	var home=h.get_ref()
	stage=next
	elapsed=0.0
	page_time=-1.0
	pending_page=false
	home.current="book" if stage=="reading" else ""
	home.note=""
	if stage=="reading":
		bookmark=maxi(1,bookmark)
		home.action="在书桌前读书"
		home.note="试读书签 · %d / %d" % [bookmark,STORY.size()]
	elif stage=="paused":
		home.action="留好书签，暂停阅读" if bookmark>0 else "等待灯光"
		home.note="太暗了，点台灯开灯。" if dark() else "点书或按空格，继续读。"
	elif stage=="idle":
		home.action="离开书桌"
		home.note="短篇集已放回桌上。"
	else:
		home.action=CAPTION[stage]
	home.queue_redraw()
	home.send()

func arrive():
	change("turn")

func check_light():
	if seated():
		if dark() or stage=="paused":change("paused")
		else:h.get_ref().note="试读书签 · %d / %d" % [bookmark,STORY.size()]

func resume():
	if stage=="paused":change("paused" if dark() else "reading")

func next_passage():
	if stage!="reading" or dark() or page_time>=0 or bookmark>=STORY.size():return
	pending_page=true
	page_time=0.0
	h.get_ref().send()

func leave(destination:Vector2,id:String,move:bool):
	exit_to=destination
	exit_id=id
	move_after=move
	if leaving():return
	# Capture the actual interrupted pose so a second click cannot snap the
	# reader to a chair she has not reached or put a second copy on the desk.
	if stage=="turn":
		rise_start=feet()
		exit_seat=0.0
		change("rise")
		return
	return_start=book_center()
	exit_seat=sitting()
	grip_start=clampf(blend()*3.0,0.0,1.0) if stage=="reach" else 1.0
	change("return")

func advance(delta:float):
	var home=h.get_ref()
	if stage=="paused":return
	elapsed+=delta
	match stage:
		"turn":
			if elapsed>=DURATION.turn:
				home.face=true
				change("reach")
		"reach":
			if elapsed>=DURATION.reach:change("sit")
		"sit":
			if elapsed>=DURATION.sit:
				change("paused" if dark() else "reading")
				if stage=="reading":home.play("book")
		"reading":
			if page_time>=0:
				page_time+=delta
				if page_time>=PAGE_TIME:
					if pending_page:bookmark=mini(STORY.size(),bookmark+1)
					change("reading")
			elif elapsed>=PAGE_INTERVAL:
				page_time=0.0
				home.send()
		"return":
			if elapsed>=DURATION["return"]:
				rise_start=feet()
				change("rise")
		"rise":
			if elapsed>=DURATION.rise:
				change("idle")
				if move_after:home.go(exit_to,exit_id)
				move_after=false

func blend() -> float:
	return smoothstep(0.0,DURATION.get(stage,1.0),elapsed)

# Pose geometry is local to the desk, in logical pixels. The approach cell
# remains the body's navigation position until the reader has stood up.
func in_scene() -> bool:
	var home=h.get_ref()
	return home.room=="bedroom" and (performing() or home.observed_pose=="reading")

func book_lifted() -> bool:
	return in_scene() and stage not in ["turn","rise"]

func chair_at() -> Vector2:
	var home=h.get_ref()
	if not home.iso:return Vector2(165,184)
	return home.layout.desk_chair

func draw_chair(tint:Color,back:bool):
	var home=h.get_ref()
	var texture=home.tex("study/back" if back else "study/seat")
	var corner=chair_at()-Vector2(21.75,57)
	home.draw_texture_rect(texture,Rect2(corner,Vector2(-43.5,62)),false,tint)

func rest_point() -> Vector2:
	var home=h.get_ref()
	if home.iso:return home.layout.book_at
	var item=home.find_prop("book")
	return Vector2(item[1],item[2]-7)

func sitting() -> float:
	match stage:
		"turn","reach":return 0.0
		"sit":return blend()
		"return":return exit_seat*(1.0-0.45*blend())
		"rise":return exit_seat*0.55*(1.0-blend())
	return 1.0

func feet() -> Vector2:
	var home=h.get_ref()
	var hip=rig.reader.anchors.seat
	var anchor=chair_at()-Vector2(7.5,16)-Vector2(hip[0]-64,hip[1]-154)*0.5
	var by_desk=home.pos+Vector2(8,-1)
	if stage=="turn":return home.pos.lerp(by_desk,blend())
	if stage=="rise":return rise_start.lerp(home.pos,blend())
	return by_desk.lerp(anchor,sitting())

func book_center() -> Vector2:
	var amount=blend() if stage=="reach" else 1.0-blend() if stage=="return" else 1.0
	var grip=rig.reader.anchors.book
	var held=feet()+Vector2(grip[0]-64,grip[1]-154)*0.5
	if stage=="paused":held.y+=6
	if stage=="return":held=return_start
	return rest_point().lerp(held,amount)-Vector2(0,4*sin(PI*amount))

func book_hit(point:Vector2) -> bool:
	return Rect2(book_center()-Vector2(17,10),Vector2(34,20)).has_point(point)

func draw_reader(tint:Color):
	var home=h.get_ref()
	var foot=feet().round()
	if stage=="turn" and blend()<0.4:
		# Plant the leading foot before pivoting toward the left edge of the desk.
		var native=home.iso and home.custom_skin==null
		var body=home.custom_skin if home.custom_skin!=null else home.tex("scene/resident" if native else "guest")
		var unit=2 if native else 1
		var stride=2 if blend()<0.14 else 0
		var flip=not home.face if native and stride==2 else home.face
		home.draw_texture_rect_region(body,Rect2(foot-Vector2(32,77),Vector2(-64 if flip else 64,80)),Rect2(stride*64*unit,0,64*unit,80*unit),tint.lerp(Color.WHITE,0.36))
		return
	var frame="pause" if stage=="paused" else "read"
	match stage:
		"turn":frame="turn"
		"reach":frame="reach"
		"sit":frame="lower" if sitting()<0.66 else "read"
		"return":frame="reach" if exit_seat<0.5 else ("lower" if blend()>0.33 else "pause")
		"rise":frame="turn" if sitting()<0.28 else "lower"
	var color=tint.lerp(Color.WHITE,0.28)
	if home.lamps.bedroom:color=color.lerp(Color('fff1cb'),0.52)
	if home.custom_skin!=null or not home.iso:
		# The public twelve-frame format keeps its original foot registration.
		var pose="sit" if sitting()>0.5 else "walk_a"
		var tex=home.custom_skin if home.custom_skin!=null else home.tex("guest")
		home.draw_texture_rect_region(tex,Rect2(foot-Vector2(32,77),Vector2(-64,80)),Rect2(home.POSES.find(pose)*64,0,64,80),color)
	else:
		var meta=rig.reader
		var k=meta.frames.find(frame)
		var src=Rect2(k*meta.cell[0],0,meta.cell[0],meta.cell[1])
		var anchor=Vector2(meta.pivot[0],meta.pivot[1])*0.5
		home.draw_texture_rect_region(home.tex("study/reader"),Rect2(foot-anchor,src.size*0.5),src,color)
	if not book_lifted():return
	var center=book_center().round()
	var turning=page_time/PAGE_TIME if page_time>=0 else 0.0
	if home.observing:turning=clampf((fmod(home.clock,5.0)-4.45)/PAGE_TIME,0,1)
	var index=roundi(turning*8)
	if stage=="paused":index=9
	var page=home.tex("study/pages")
	var bounds=Rect2(center-Vector2(15,10),Vector2(30,20))
	var contact=clampf(blend()*3.0,0.0,1.0) if stage=="reach" else 1.0
	if stage=="return":contact=grip_start*clampf((1.0-blend())*3.0,0.0,1.0)
	var hands=[]
	for side in [-1,1]:
		var joint=rig.reader.anchors.shoulder
		var arm=foot+Vector2((joint[0]-64)*0.5+side*7,(joint[1]-154)*0.5)
		var finger=rig.reader.anchors.hands[0 if side<0 else 1]
		var spine=rig.reader.anchors.book
		var grip=center+Vector2(finger[0]-spine[0],finger[1]-spine[1])*0.5
		if side>0:grip+=Vector2(-6,-4)*sin(PI*turning)
		var hand=(arm+Vector2(0,6)).lerp(grip,contact)
		var elbow=arm.lerp(hand,0.5)+Vector2(2,3)
		var sleeve=PackedVector2Array([arm,elbow,hand])
		home.draw_polyline(sleeve,Color('532f3c')*color,5)
		home.draw_polyline(sleeve,Color('ffe5b8')*color,3.5)
		hands.append(hand)
	home.draw_texture_rect_region(page,bounds,Rect2(index*72,0,72,48),color)
	for hand in hands:
		home.draw_circle(hand,2.4,Color('562f3c')*color)
		home.draw_circle(hand,1.8,Color('ffcd97')*color)
