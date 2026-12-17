extends SceneTree

var home
var desk
var failed := false

func _initialize():
	home=load('res://house.tscn').instantiate()
	root.add_child(home)
	desk=home.desk
	call_deferred('check')

func expect(value:bool, label:String):
	if not value:
		failed=true
		push_error(label+" | "+str(desk.view()))

func tick_until(state:String):
	for i in range(300):
		if desk.stage==state:return
		home._process(1.0/60)
	expect(false,'Timeout waiting for '+state)

func cmd(value:String):home.command([value])

func check():
	home.set_process(false)
	for iso in [true,false]:
		home.iso=iso
		cmd('reset');cmd('room:bedroom')
		var point=Vector2(154,101) if iso else Vector2(134,115)
		expect(home.hit(point)=='book','Book click')
		expect(home.hit(Vector2(187,91) if iso else Vector2(177,115))=='journal','Journal click')
		expect(home.hit(home.layout.lighting if iso else Vector2(90,103))=='desk_lamp','Lamp click')
		for stop in ['approach','turn','reach','sit']:
			cmd('book:start');tick_until(stop)
			home._process(0.07)
			var before=desk.feet() if desk.performing() else home.pos
			home.go(Vector2(228,208),'')
			if desk.performing():expect(desk.feet().distance_to(before)<0.1,'No snap during '+stop)
			tick_until('idle')
			expect(desk.bookmark==0 and not desk.book_lifted(),'Early exit '+stop)
			home.enter('bedroom')
		cmd('phase:night');cmd('book:start');tick_until('paused')
		expect(desk.bookmark==0 and home.current=='','No progress starting in dark')
		cmd('book:resume');expect(desk.stage=='paused','Cannot read in dark')
		cmd('book:light');expect(desk.stage=='paused','Manual resume required')
		cmd('book:resume');expect(desk.stage=='reading' and desk.bookmark==1,'First passage')
		for i in range(4):
			desk.advance(5.0);expect(desk.page_time>=0,'Automatic turn')
			desk.advance(0.6);home.go(home.target_for('book'),'book')
		expect(desk.bookmark==1,'No progress on animation or repeated clicks')
		cmd('book:next');desk.advance(0.25);cmd('light');desk.advance(2.0)
		expect(desk.bookmark==1 and desk.stage=='paused','No commit on interrupted turn')
		home.go(home.target_for('desk_lamp'),'desk_lamp');expect(desk.stage=='paused','Lamp from seat')
		expect(home.hit(desk.book_center())=='book','Held book hotspot')
		home.go(home.target_for('book'),'book');cmd('book:next');cmd('book:next');desk.advance(0.6)
		expect(desk.bookmark==2,'Single advance')
		cmd('light');cmd('light');cmd('book:resume')
		expect(desk.bookmark==2 and desk.stage=='reading','Resume same passage')
		cmd('view');expect(desk.stage=='reading' and desk.bookmark==2,'Reading across view change');cmd('view')
		cmd('book:next');desk.advance(0.6);cmd('book:next');desk.advance(0.6)
		expect(desk.bookmark==3 and not desk.pending_page,'Last passage')
		home.go(home.target_for('journal'),'journal');tick_until('rise');tick_until('idle')
		for i in range(120):home._process(1.0/60)
		expect(home.current=='journal' and not desk.book_lifted(),'Leave for a second interaction')
		cmd('book:start');tick_until('reading');expect(desk.bookmark==3,'Return to bookmark')
		cmd('room:living');expect(desk.stage=='idle' and desk.bookmark==3,'Leave room')
		cmd('present:{"room":"bedroom","posture":"reading"}');cmd('book:next');cmd('book:start')
		expect(home.observing and desk.bookmark==0 and home.current=='' and desk.stage=='idle','Observation isolated')
		cmd('sandbox');expect(not home.observing and desk.bookmark==0,'Reset')
	print('Desk rehearsal ', 'FAILED' if failed else 'PASS')
	quit(1 if failed else 0)
