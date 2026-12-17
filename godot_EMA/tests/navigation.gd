extends SceneTree

func _initialize():
	var room=load("res://house.tscn").instantiate()
	root.add_child(room)
	call_deferred("check",room)

func check(home):
	var count=0
	for name in home.rooms:
		home.enter(name)
		var spawn=home.pos
		for item in home.layout.elements:
			if not home.find_prop(item.id):continue
			var center=(item.tr*(item.texture.get_size()/2-item.pivot)).round()
			if item.id.ends_with("lamp"):center=home.layout.lighting
			if home.hit(center)!=item.id:
				push_error("misaligned sprite "+name+"/"+item.id)
				quit(1);return
		for target in home.layout.approaches:
			var point=home.layout.approaches[target]
			home.pos=spawn
			home.go(point,target)
			if home.path.is_empty() or home.path[-1]!=point:
				push_error("unreachable "+name+"/"+target)
				quit(1);return
			home.pos=point
			if home.closest()!=target:
				push_error("ambiguous "+name+"/"+target)
				quit(1);return
			count+=1
	print("Approaches ",count)
	quit(0 if count==23 else 1)
