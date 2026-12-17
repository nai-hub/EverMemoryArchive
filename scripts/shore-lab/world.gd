extends SceneTree

const START := {
	"bedroom": ["bed", "pillow", "blanket", "clock", "trunk", "slippers"],
	"living": ["book", "paper", "pencil", "lamp", "box", "sofa", "map", "plant"],
	"kitchen": ["cup", "jar", "stove", "spoon", "pan", "plate", "kettle", "table", "apple"],
	"garden": ["flower", "bench", "leaf", "basket", "watering_can", "seed"],
	"beach": ["shell", "stone", "sand", "driftwood", "coral", "feather"],
}
const FIXED := ["bed", "sofa", "stove", "table", "bench"]
const CONTAINERS := ["trunk", "box", "cup", "jar", "basket"]
const MORNING := 7 * 60
const BOOK_TIME := 9 * 60
const RAIN_START := 11 * 60
const RAIN_END := 13 * 60
const DAY := 24 * 60

var rooms := START.keys()
var paths := AStar2D.new()


func _initialize() -> void:
	var args := OS.get_cmdline_user_args()
	if args.is_empty() or not DirAccess.dir_exists_absolute(args[0]):
		quit(2)
		return
	# bedroom -- living -- garden -- beach, with kitchen below living.
	var points := [Vector2.LEFT, Vector2.ZERO, Vector2.DOWN, Vector2.RIGHT, Vector2(2, 0)]
	for i in rooms.size():
		paths.add_point(i, points[i])
	for edge in [[0, 1], [1, 2], [1, 3], [3, 4]]:
		paths.connect_points(edge[0], edge[1])
	quit(_serve(args[0]))


func _serve(folder: String) -> int:
	var index := 0
	while true:
		var request := folder.path_join("req%d.json" % index)
		var deadline := Time.get_ticks_msec() + 15000
		while not FileAccess.file_exists(request):
			if Time.get_ticks_msec() >= deadline:
				return 3
			OS.delay_msec(5)
		var msg = JSON.parse_string(FileAccess.get_file_as_string(request))
		if not msg is Dictionary or not msg.get("action") is Dictionary:
			return 4
		var op: String = msg.action.get("op", "")
		if op == "quit":
			return 0
		if (index == 0 or msg.get("state") == null) and op != "sense":
			return 4
		var s: Dictionary = msg.state if msg.get("state") != null else _new_world()
		var before := int(s.minute)
		var receipt := _act(s, op, msg.action.get("target", ""), msg.action.get("item", ""))
		receipt.spent = int(s.minute) - before
		var response := folder.path_join("res%d.json" % index)
		var file := FileAccess.open(response + ".tmp", FileAccess.WRITE)
		if file == null:
			return 5
		var written := file.store_string(JSON.stringify({"state": s, "view": _view(s), "receipt": receipt}))
		file.close()
		if not written or DirAccess.rename_absolute(response + ".tmp", response) != OK:
			return 5
		index += 1
	return 0


func _new_world() -> Dictionary:
	# Each item has exactly one location, a room, "held", or a container ID.
	var loc := {}
	for room in START:
		for id in START[room]:
			loc[id] = room
	return {"minute": MORNING, "room": "bedroom", "loc": loc, "energy": 100,
		"lamp_on": false, "progress": 0, "drawings": {"flower": 0, "shell": 0}}


func _local(s: Dictionary, id: String) -> bool:
	return s.loc.get(id) in [s.room, "held"]


func _items(s: Dictionary, place: String) -> Array:
	var ids := []
	for id in s.loc:
		if s.loc[id] == place:
			ids.append(id)
	ids.sort()
	return ids


func _lit(s: Dictionary) -> bool:
	var hour := int(s.minute) % DAY
	return (hour >= 360 and hour < 1080) or (s.lamp_on and _local(s, "lamp"))


func _view(s: Dictionary) -> Dictionary:
	var t := int(s.minute)
	return {"minute": t, "room": s.room, "visible": _items(s, s.room), "held": _items(s, "held"),
		"weather": "rain" if t >= RAIN_START and t < RAIN_END else "clear",
		"tide": "high" if t % 720 < 360 else "low",
		"light": _lit(s), "energy": int(s.energy)}


func _advance(s: Dictionary, minutes: int, destination := "", gain := 0) -> void:
	var start := int(s.minute)
	s.minute = start + minutes
	s.energy = clampi(int(s.energy) + (gain if gain > 0 else -ceili(minutes / 5.0)), 0, 100)
	if start < BOOK_TIME and s.minute >= BOOK_TIME:
		var present: String = s.room
		if destination != "":
			present = destination if s.minute == BOOK_TIME else ""
		var place: String = s.loc.book
		while place in CONTAINERS:
			place = s.loc[place]
		if place not in ["held", "kitchen", present]:
			s.loc.book = "kitchen"
	if destination != "":
		s.room = destination


func _fail(reason: String) -> Dictionary:
	return {"ok": false, "reason": reason}


func _act(s: Dictionary, op: String, target: String, item: String) -> Dictionary:
	var result := {"ok": true, "reason": "ok"}
	var minutes := 5
	var gain := 0
	match op:
		"sense":
			return result
		"move":
			if target not in START:
				return _fail("unknown_room")
			if target == s.room:
				return _fail("already_here")
			var path := paths.get_id_path(rooms.find(s.room), rooms.find(target))
			for i in range(1, path.size()):
				_advance(s, 10, rooms[path[i]])
			return result
		"take":
			if s.loc.get(target) != s.room:
				return _fail("not_visible")
			if target in FIXED:
				return _fail("fixed")
			s.loc[target] = "held"
		"drop":
			if s.loc.get(target) != "held":
				return _fail("not_held")
			s.loc[target] = s.room
		"put", "inspect", "retrieve":
			if target not in CONTAINERS or not _local(s, target):
				return _fail("no_local_container")
			if op == "inspect":
				result.contents = _items(s, target)
			elif op == "put":
				if s.loc.get(item) != "held" or item == target:
					return _fail("invalid_item")
				s.loc[item] = target
			else:
				if s.loc.get(item) != target:
					return _fail("not_inside")
				s.loc[item] = "held"
		"read":
			if target != "book" or not _local(s, target):
				return _fail("no_local_book")
			if not _lit(s):
				return _fail("dark")
			if s.progress >= 3:
				return _fail("finished")
			s.progress = int(s.progress) + 1
			result.progress = s.progress
			minutes = 20
		"draw":
			if target not in s.drawings or not _local(s, target):
				return _fail("no_local_subject")
			if not _local(s, "paper") or not _local(s, "pencil"):
				return _fail("need_paper_and_pencil")
			minutes = 30
			if s.room in ["garden", "beach"] and s.minute < RAIN_END and s.minute + minutes > RAIN_START:
				_advance(s, maxi(0, RAIN_START - int(s.minute)))
				return _fail("rain")
			s.drawings[target] = int(s.drawings[target]) + 1
			result.drawings = s.drawings[target]
		"switch":
			if target != "lamp" or not _local(s, target):
				return _fail("no_local_lamp")
			s.lamp_on = not s.lamp_on
		"cook":
			if target != "stove" or not _local(s, target):
				return _fail("no_local_stove")
			if s.loc.has("meal"):
				return _fail("meal_pending")
			s.loc["meal"] = s.room
			minutes = 30
		"eat":
			if target not in ["meal", "apple"] or not _local(s, target):
				return _fail("no_local_food")
			s.loc.erase(target)
			minutes = 10
			gain = 35 if target == "meal" else 15
		"rest":
			minutes = 30
			gain = 25
		"wait":
			minutes = 30
		"sleep":
			if s.room != "bedroom":
				return _fail("need_bedroom")
			minutes = DAY - int(s.minute) % DAY + MORNING
			gain = 100
		_:
			return _fail("unknown_op")
	_advance(s, minutes, "", gain)
	return result
