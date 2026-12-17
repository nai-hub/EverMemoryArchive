extends Node2D

# A presentation-only sandbox. Never talks to the live simulation or a provider.
var rooms: Dictionary = JSON.parse_string(FileAccess.get_file_as_string("res://rooms.json"))
var room := "living"
var phase := "day"
var rain := false
var lamps := {"living":false, "bedroom":false, "kitchen":false, "garden":false}
var sound := false
var halted := false
var clock := 0.0
var pos := Vector2.ZERO
var path := PackedVector2Array()
var grid := AStarGrid2D.new()
var goal := ""
var current := ""
var hover := ""
var action := "在客厅闲逛"
var note := "试着点一下旧钢琴。"
var desk = preload("res://desk.gd").new(self)
var snacks := 0
var tea := false
var since := 0.0
var face := false
var textures := {}
var stream := AudioStreamPlayer.new()
var web
var callback
var iso := true
var layout = preload("res://axon.gd").new(self)
var observing := false
var hidden_actor := false
var observed_pose := ""
var custom_skin: ImageTexture
var skin_revision := 0
const POSES = ["idle","blink","walk_a","walk_b","breathe","sit","read","tea","sleep","page","smile","play"]
var frames := 0
const TINT = {"day":Color.WHITE, "dusk":Color("ffa88b"), "night":Color("606c9e")}
const SONGS = {"piano":[392,493.88,587.33,739.99,659.25,587.33,493.88,392],"chime":[1174.66,1760,1318.51],"tea":[329.63,440],"book":[523,659]}

func _ready():
	scale=Vector2(2,2)
	texture_filter=CanvasItem.TEXTURE_FILTER_NEAREST
	add_child(stream)
	for key in rooms:
		for s in rooms[key].sprites:
			tex(s[0])
	if OS.has_feature("web"):
		web = JavaScriptBridge.get_interface("window")
		callback = JavaScriptBridge.create_callback(command)
		web.cabin = callback
		JavaScriptBridge.eval("window.emitCabin=function(data){window.cabinState=JSON.parse(data);window.parent.postMessage(window.cabinState,location.origin==='null'?'*':location.origin)}",true)
	enter("living")

func tex(id: String) -> Texture2D:
	if not textures.has(id):
		var p := ("res://art/" if id.begins_with("axon/") or id.begins_with("scene/") or id.begins_with("study/") else "res://art/env/") + id + ".png"
		if not ResourceLoader.exists(p): p = "res://art/props/" + id + ".png"
		textures[id] = load(p)
	return textures[id]

func send():
	if web == null: return
	var near = [] if observing else find_prop(hover if hover else closest())
	var data = {"type":"cabin", "customSkin":custom_skin!=null, "skinRevision":skin_revision, "iso":iso, "observing":observing, "hiddenActor":hidden_actor, "posture":observed_pose, "room":room,"phase":phase,"rain":rain,"light":lamps[room],"sound":sound,"action":action,"note":note,"focus":near[3] if near else "", "active":current,"reading":desk.bookmark,"desk":desk.view(),"paused":halted,"at":null if hidden_actor else [roundi(pos.x),roundi(pos.y)],"place":null if hidden_actor else rooms[room].place}
	web.emitCabin(JSON.stringify(data))

# A pose is a visual hint only. Never invoke the interactive action executor here.
func present(value):
	var view = JSON.parse_string(value)
	if not view is Dictionary: return
	observing = true
	hidden_actor = true
	observed_pose = ""
	current = ""
	path.clear()
	goal = ""
	hover = ""
	stream.stop()
	sound = false
	tea = false
	desk.reset(true)
	snacks = 0
	phase = "day"
	rain = false
	for k in lamps: lamps[k] = false
	var captions = {"idle":"休息中", "reading":"阅读中", "sleeping":"睡眠中", "walking":"走动中", "resting":"休息中", "organizing":"整理中"}
	if not rooms.has(view.get("room")) or not captions.has(view.get("posture")):
		action = "没有可展示的室内位置"
		note = "画面已暂停显示角色"
	else:
		enter(view.room, false)
		hidden_actor = false
		observed_pose = view.posture
		action = rooms[room].title + " · " + captions[observed_pose]
		note = "仅演示位置与姿态，家具和时段为布景"
		if observed_pose == "reading" and room == "bedroom": pos = layout.approaches.book if iso else Vector2(135,182)
		if observed_pose == "resting" and room == "garden": pos = layout.approaches.chair if iso else Vector2(405,157)
		if observed_pose == "sleeping" and room == "bedroom": pos = layout.approaches.bed if iso else Vector2(382,153)
	queue_redraw()
	send()

# A skin is local presentation data, never a path or an identity.
func apply_skin(payload: String):
	if payload.is_empty():
		custom_skin=null
	elif payload.length()<=400000:
		var raw=Marshalls.base64_to_raw(payload)
		if raw.size()<33 or raw.slice(0,8).hex_encode()!="89504e470d0a1a0a":return
		if raw.slice(16,24).hex_encode()!="0000030000000050":return
		var image=Image.new()
		if image.load_png_from_buffer(raw)!=OK or image.get_size()!=Vector2i(768,80):return
		if image.detect_alpha()==Image.ALPHA_NONE:return
		for n in range(12):
			var cell=image.get_region(Rect2i(n*64,0,64,80))
			if not cell.get_used_rect().has_area():return
		custom_skin=ImageTexture.create_from_image(image)
	else:return
	skin_revision+=1
	queue_redraw()
	send()

func command(args):
	if args.size()!=1 or typeof(args[0])!=TYPE_STRING: return
	var cmd: String = args[0]
	if cmd.begins_with("skin:"):
		apply_skin(cmd.trim_prefix("skin:"))
		return
	if cmd == "view":
		var keep_seat=desk.seated()
		var was_paused=desk.stage=="paused"
		iso = not iso
		if observing and hidden_actor:
			enter(room,false)
			present("{}")
		elif observing:
			present(JSON.stringify({"room":room,"posture":observed_pose}))
		elif keep_seat:
			enter(room,false)
			pos=layout.approaches.book if iso else Vector2(134,180)
			face=true
			desk.change("paused" if was_paused else "reading")
		else:
			enter(room)
		return
	if cmd.begins_with("present:"):
		present(cmd.trim_prefix("present:"))
		return
	if cmd == "sandbox":
		observing = false
		hidden_actor = false
		observed_pose = ""
		cmd = "reset"
	if observing and cmd not in ["pause","resume"]: return
	if cmd.begins_with("book:"):
		if halted or room!="bedroom":return
		match cmd:
			"book:light":
				toggle();send()
			"book:resume":desk.resume()
			"book:next":desk.next_passage()
			"book:leave":
				if desk.seated():desk.leave(pos,"",false)
			"book:start":
				if desk.stage=="idle":go(target_for("book"),"book")
		return
	var sub = cmd.get_slice(":",1)
	if cmd.begins_with("room:") and rooms.has(sub): enter(sub)
	elif cmd.begins_with("phase:") and TINT.has(sub):
		phase = sub
		note = {"day":"日光落在木地板上。","dusk":"海面被晚霞染成蜜桃色。","night":"远处的灯塔亮了。"}[phase]
		check_light()
	elif cmd == "rain":
		rain = not rain
		note = "听见雨落在屋檐上。" if rain else "乌云散开了。"
	elif cmd == "light": toggle()
	elif cmd == "sound":
		sound = not sound
		if sound: play("chime")
		else: stream.stop()
	elif cmd == "reset":
		phase="day"; rain=false; desk.reset(true); snacks=0; tea=false; sound=false
		for k in lamps: lamps[k]=false
		enter("living")
	elif cmd in ["pause","resume"]:
		halted = cmd == "pause"
		stream.stream_paused=halted
		RenderingServer.render_loop_enabled = not halted
		Engine.max_fps = 4 if halted else 60
		set_process(not halted)
		set_process_input(not halted)
		queue_redraw()
	send()

func check_light():
	desk.check_light()
	if current=="journal" and phase=="night" and not lamps[room]:
		current="";action="暂时合上书";note="光线不够，先打开书桌左边的台灯吧。"

func toggle():
	lamps[room]=not lamps[room]
	note="灯亮了。" if lamps[room] else "灯熄了。"
	check_light()

func enter(key, notify := true):
	desk.reset()
	position=Vector2(0,74 if iso else 38)
	room=key; goal="";current="";hover="";path.clear();stream.stop()
	pos=Vector2(rooms[key].spawn[0],rooms[key].spawn[1]);face=false
	action="在"+rooms[key].title+"闲逛"
	note={"living":"点一下钢琴，试试那段旋律。","kitchen":"餐台上有陶瓷茶具和一盘点心。","bedroom":"点书桌中间的短篇集，坐下读一会儿。","garden":"屋檐下挂着玻璃风铃。"}[room]
	if iso:
		layout.pointer=Vector2(-1,-1)
		layout.arrange(key)
		pos=layout.free_point(Vector2(228,208))
	grid.region=Rect2i(10,24,101,39);grid.cell_size=Vector2(4,4)
	grid.diagonal_mode=AStarGrid2D.DIAGONAL_MODE_ONLY_IF_NO_OBSTACLES
	grid.update()
	for ix in range(10,111):
		for iy in range(24,63):
			var cell=Vector2i(ix,iy)
			grid.set_point_solid(cell,blocked(Vector2(cell)*4))
	if notify: send()

func blocked(p: Vector2) -> bool:
	if iso:return layout.blocked(p)
	if p.x<40 or p.x>440 or p.y<168 or p.y>248: return true
	for s in rooms[room].sprites:
		if s[0]=="table" and abs(p.x-s[1])<62 and p.y>s[2]-36 and p.y<s[2]+6: return true
	return false

func find_prop(id):
	for s in rooms[room].sprites:
		if s[0]==id and s.size()>3: return s
	return []

func closest():
	var best="";var dist=37.0
	for s in rooms[room].sprites:
		if s.size()<4:continue
		var r=pos.distance_to(layout.approaches[s[0]] if iso else Vector2(s[4],s[5]))
		if r<dist:best=s[0];dist=r
	return best

func target_for(id:String) -> Vector2:
	if iso:return layout.approaches[id]
	var s=find_prop(id)
	return Vector2(s[4],s[5])

func hit(p):
	if desk.seated() and desk.book_hit(p):return "book"
	if iso:return layout.hit(p)
	var sprites=rooms[room].sprites
	for i in range(sprites.size()-1,-1,-1):
		var s=sprites[i]
		if s.size()<4:continue
		var size=tex(s[0]).get_size()
		if Rect2(Vector2(s[1]-size.x/2,s[2]-size.y),size).grow(2).has_point(p): return s[0]
	return ""

func go(p: Vector2,id: String):
	var dest = Vector2i(clampi(roundi(p.x/4),10,110),clampi(roundi(p.y/4),42,62))
	if iso:
		var uv=layout.floor_uv(p)
		if not id and (uv.x<0 or uv.y<0 or uv.x>12 or uv.y>12):return
		dest=Vector2i(layout.free_point(p)/4)
	if grid.is_point_solid(dest):return
	if desk.performing():
		if id=="desk_lamp":
			toggle();send();return
		if id=="book" and not desk.leaving():
			desk.resume();return
		desk.leave(p,id,true)
		return
	if id=="book" and desk.stage=="approach":return
	var start = Vector2i((pos/4).round())
	if grid.is_point_solid(start):return
	path=grid.get_point_path(start,dest)
	if path.is_empty():return
	desk.stage="approach" if id=="book" else "idle"
	goal=id; current="";action="走向"+find_prop(id)[3] if id else "在屋里散步";note=""
	send()

func _input(event):
	if observing: return
	if event is InputEventMouseMotion:
		layout.pointer=to_local(event.position)
		var id=hit(to_local(event.position))
		if id!=hover:
			hover=id;Input.set_default_cursor_shape(Input.CURSOR_POINTING_HAND if id else Input.CURSOR_ARROW);send()
	# Ignore the duplicate mouse click Godot may synthesize for a touch.
	if event is InputEventMouseButton and event.device==InputEvent.DEVICE_ID_EMULATION:return
	if (event is InputEventMouseButton and event.button_index==MOUSE_BUTTON_LEFT and event.pressed) or (event is InputEventScreenTouch and event.pressed):
		var id=hit(to_local(event.position));var s=find_prop(id)
		if s: go(target_for(id),id)
		else: go(to_local(event.position),"")
	if event is InputEventKey and event.pressed and not event.echo:
		if event.keycode==KEY_SPACE:
			if desk.performing():desk.resume()
			elif closest():go(target_for(closest()),closest())
		if event.keycode==KEY_V:command(["view"])
		if event.keycode==KEY_L:command(["light"])
		if event.keycode==KEY_T:command(["phase:"+{"day":"dusk","dusk":"night","night":"day"}[phase]])
		if event.keycode==KEY_M:command(["sound"])
		if event.keycode==KEY_R:command(["rain"])
		if event.keycode>=KEY_1 and event.keycode<=KEY_4: enter(["living","bedroom","kitchen","garden"][event.keycode-KEY_1])

func play(id):
	if not sound or not SONGS.has(id):return
	var song=SONGS[id];var audio=AudioStreamWAV.new();audio.format=AudioStreamWAV.FORMAT_16_BITS;audio.mix_rate=22050
	var bytes=PackedByteArray();bytes.resize(song.size()*2*5300)
	for i in range(song.size()):
		for j in range(5300):
			var t=j/22050.0;var w=t*TAU*song[i]
			bytes.encode_s16(2*(i*5300+j),int(4500*(sin(w)+0.22*sin(w*2))*exp(-14*t)*minf(1,t*180)*(1.0-j/5300.0)))
	audio.data=bytes;stream.stream=audio;stream.play()

func use_prop(id):
	if id=="book":
		desk.arrive();return
	current=id;since=clock;note="";var s=find_prop(id);action="看看"+s[3]
	match id:
		"desk_lamp","floor_lamp":toggle();action="按下"+s[3]+"开关"
		"piano":action="弹奏旧钢琴";note="海风小调 · 八个音符"
		"sofa","chair","swing":action="坐在"+s[3]+"上休息";note="停下来，听一会儿海风。"
		"tea":tea=true;action="沏了一壶茶";note="茶杯上冒出热气。"
		"plate":
			if snacks==0:snacks=1;action="尝了一块饼干";note="留几块给明天。"
			else:note="余下的点心留给明天。"
		"journal":action="在手账上写字";check_light()
		"bed":action="靠在床边打个盹"
		"whale":action="揉了揉鲸鱼玩偶";note="软绵绵的。"
		"telescope":action="望向灯塔";note="今晚适合看星星。" if phase=="night" and not rain else "远处是海上的小船。"
		"chime":action="轻轻拨动风铃";note="叮——"
		"plant":action="看看新叶";note="叶尖还有小小的水珠。"
		"desk":action="整理桌面"
		"counter":action="整理备餐用具"
		"table":action="擦了擦桌子"
	if not sound and SONGS.has(id) and current:note+="  开启声音可试听。"
	if current:play(id)
	send()

func _process(delta):
	frames+=1;clock+=delta
	if web!=null and frames%6==0: web.cabinTick=frames
	if observing:
		if frames%2==0: queue_redraw()
		return
	var axis=Input.get_vector("ui_left","ui_right","ui_up","ui_down")
	if desk.performing():
		if axis!=Vector2.ZERO and not desk.leaving():desk.leave(pos,"",false)
		desk.advance(delta)
		queue_redraw()
		return
	if axis!=Vector2.ZERO:
		if desk.stage=="approach":desk.reset()
		if current or not path.is_empty() or action!="自由走动":
			goal="";current="";path.clear();action="自由走动";note="";send()
		var p=pos+axis*delta*90
		if not blocked(p) and not blocked(p.snapped(Vector2(4,4))) and (not iso or layout.reachable.has(p.snapped(Vector2(4,4)))):pos=p
		face=axis.x<0
	elif path.size()>0:
		face=pos.x>path[0].x
		pos=pos.move_toward(path[0],delta*98)
		if pos==path[0]:
			path.remove_at(0)
			if path.is_empty():
				var done=goal;goal=""
				if done:use_prop(done)
				else: action="停下脚步";send()
	elif action=="自由走动":action="停下脚步";send()
	if frames%2==0:queue_redraw()

func put(id:String,x:float,y:float,c:Color=Color.WHITE,flip:=false):
	var t=tex(id)
	var at=Vector2(round(x-t.get_width()/2.0),round(y-t.get_height()))
	if flip:draw_texture_rect(t,Rect2(at,Vector2(-t.get_width(),t.get_height())),false,c)
	else:draw_texture(t,at,c)

func guest(tint):
	if hidden_actor: return
	if desk.in_scene():
		desk.draw_reader(tint)
		return
	var pose="blink" if fmod(clock,4.0)<0.15 else "idle"
	var p=pos.round()
	if observed_pose=="reading":pose="read"
	elif observed_pose=="resting":pose="sit"
	elif observed_pose=="sleeping":pose="sleep"
	elif path.size()>0 or action=="自由走动" or observed_pose=="walking":
		pose="walk_a" if int(clock*7)%2==0 else "walk_b"
	elif current in ["sofa","chair","swing","bed"]:
		pose="sleep" if current=="bed" else "sit"
		var s=find_prop(current)
		p=layout.seats[current] if iso else Vector2(s[1],s[2]-10)
		if current=="swing" and not iso:p.x+=round(3*sin(clock*2))
	elif current=="tea":pose="tea"
	elif current=="whale":pose="smile"
	elif current=="piano":pose="play" if fmod(clock,0.46)<0.23 else "breathe"
	elif fmod(clock,2.2)>1.6:pose="breathe"
	var playing=iso and current=="piano"
	if playing:p=Vector2(143,170)
	if iso and observed_pose=="sleeping" and layout.seats.has("bed"):p=layout.seats.bed
	if iso and observed_pose=="resting" and layout.seats.has("chair"):p=layout.seats.chair
	if pose not in ["sit","sleep"] and not playing:
		if iso:layout.pool(p,Vector2(23,6),Color("281928a6"),false)
		else:put("shadow",p.x,p.y+7,Color(1,1,1,0.65))
	var k=POSES.find(pose)
	var native=custom_skin==null and iso
	var texture=custom_skin if custom_skin!=null else tex("scene/resident" if native else "guest")
	var unit=2 if native else 1
	var mirror=face
	if native:
		if pose in ["walk_a","walk_b"]:mirror=not face
		if playing:mirror=false
	var dimensions=Vector2(64,80)
	if playing:dimensions*=0.92
	var sprite=Rect2(p-Vector2(dimensions.x*.5,dimensions.y*77/80),dimensions)
	if mirror:sprite.size.x*=-1
	draw_texture_rect_region(texture,sprite,Rect2(k*64*unit,0,64*unit,80*unit),tint.lerp(Color.WHITE,0.36))
	if current in ["bed","piano","journal","whale"] and (current=="bed" or clock-since<2.5):
		for i in range(3):
			var v=fmod(clock*14+9*i,30.0)
			var a=(p+Vector2(24+v*0.35,-54-v)).round()
			var c=Color(1,0.9,0.63,1-v/30)
			if current=="bed":
				draw_polyline(PackedVector2Array([a,a+Vector2(5,0),a+Vector2(0,5),a+Vector2(5,5)]),c,2)
			else:
				draw_circle(a,2.5,c);draw_line(a+Vector2(2,0),a+Vector2(2,-7),c,2);draw_line(a+Vector2(2,-7),a+Vector2(5,-6),c,2)

func _draw():
	if iso:
		layout.draw_room()
		return
	draw_rect(Rect2(0,-19,480,308),Color('17243f'))
	var tint:Color=TINT[phase]
	if rain:tint=tint*Color("b5c3cf")
	var outside=room=="garden"
	var lit:bool=lamps[room]
	var sprites=rooms[room].sprites
	var key="floor_lamp" if room=="living" else "desk_lamp"
	var lamp=find_prop(key)
	var bulb=Vector2(lamp[1],lamp[2]-(68 if room=="living" else 22)) if lamp else Vector2(238,91)
	draw_texture(tex("sea_"+phase),Vector2.ZERO,Color("98adcc") if rain else Color.WHITE)
	for i in range(28):
		var x=int(clock*3.0+i*121)%480
		draw_rect(Rect2(x,108+(i*39)%23,4+i%7,1),Color(1,0.95,0.8,0.3+sin(clock*2+i)*0.28))
	if phase=="night":put("glow",292,145,Color(1,1,1,0.4+0.24*sin(clock*2)))
	if rain:
		for i in range(172):
			var a=Vector2(fposmod(i*63-clock*32,480),fposmod(i*37+clock*138,168)).round()
			draw_line(a,a+Vector2(-2,7),Color(0.84,0.94,1,0.54),1)
	draw_texture(tex("oak"),Vector2.ZERO,tint)
	if outside:draw_texture(tex("pergola"),Vector2.ZERO,tint)
	else:
		draw_texture(tex("wall"),Vector2.ZERO,tint)
		draw_texture(tex("frame"),Vector2.ZERO,tint)
		put("curtain",152,126,tint);put("curtain",328,126,tint,true)
	if phase!="night" and not rain:
		for x in [159,224,285]:
			var offset=-90 if phase=="dusk" else -55
			draw_colored_polygon(PackedVector2Array([Vector2(x,145),Vector2(x+49,145),Vector2(x+49+offset,262),Vector2(x+offset,262)]),Color(1,0.89,0.53,0.21))
	if lit and not lamp:
		for x in range(58,458,90):put("glow",x,133,Color(1,1,1,0.72))
	# Depth split: occlude the guest behind the dining table or a front planter.
	var drawn=false
	for s in sprites:
		var id=s[0];var x:float=s[1];var y:float=s[2]
		if id=="book" and desk.book_lifted():continue
		if not drawn and y>pos.y and (id=="table" or y>250):
			guest(tint);drawn=true
		if id=="swing" and current==id:x+=3*sin(clock*2)
		if id=="chime":x+=sin(clock*3)*(3.0 if current==id else 1.0)
		if id=="whale" and current==id and clock-since<2.5:y-=abs(sin((clock-since)*5))*4
		if id in ["piano","bed","desk","table","sofa","counter","chair"]:
			draw_texture_rect(tex("shadow"),Rect2(x-tex(id).get_width()/2-6,y-12,tex(id).get_width()+12,20),false)
		var shade=tint
		if lit:shade=tint.lerp(Color("ffefca"),0.76*clampf(1-Vector2(x,y-20).distance_to(bulb)/170,0,1))
		if id==hover or id==goal:shade=shade.lerp(Color.WHITE,0.7)
		if id==key and lit: id+="_on";shade=Color.WHITE
		put(id,x,y,shade)
		if s[0]==hover or (not hover and s[0]==goal):
			var mark=Vector2(x,max(4,y-tex(id).get_height()-6+sin(clock*6)*2)).round()
			for j in range(4):draw_line(mark+Vector2(-4+j,j),mark+Vector2(4-j,j),Color("fff8ae"),1)
		if id=="journal" and current=="journal":
			for n in range(mini(3,int((clock-since)*2))):
				draw_rect(Rect2(x-7,y-10+n*2,6,1),Color("#693d40"))
		if id=="tea" and tea:
			for i in range(3):
				var a=fmod(clock*10+i*6,20.0)
				draw_circle(Vector2(x-7+sin(a)*2,y-23-a),2,Color(1,1,1,0.72-a/30))
	if room=="bedroom":
		desk.draw_chair(tint,false)
		if not desk.in_scene():desk.draw_chair(tint,true)
	if not drawn:guest(tint)
	if desk.in_scene():desk.draw_chair(tint,true)
	if outside and rain:
		for i in range(48):
			var v=fmod(clock*138+i*59,270)
			var from=Vector2(fposmod(i*47-clock*32,480),v).round()
			draw_line(from,from+Vector2(-2,7),Color(0.9,0.98,1,0.44),1)
	if lit:put("glow",bulb.x,bulb.y+85,Color(1,1,1,0.54))
	if phase!="night" and not rain:
		for i in range(13):draw_rect(Rect2(144+i*13+sin(clock+i)*6,149-fmod(clock*5+i*29,92),1,1),Color(1,0.95,0.72,0.6))
