extends SceneTree
## Headless checks that the realistic Site 0 look is presentation only:
##   godot --headless --path PRIM3/desktop -s res://tests/site0_look_test.gd
## The master is loaded raw and again through the viewer; names, hierarchy, transforms and every
## vertex position must match, all nine levels must toggle, no texture may be missing, and the
## dressing must stay outside the master's hierarchy. Needs build.sh --sync (or a repo checkout).

const Facility := preload("res://scripts/facility.gd")
const Look := preload("res://scripts/site0_look.gd")
const FORBIDDEN := ["L3_PRIME_ELEVATED_DEPARTURE_SPUR", "L3_PRIME_SPUR_SUPPORT_00", "L3_PRIME_SPUR_SUPPORT_01", "L3_PRIME_SPUR_SUPPORT_02", "L3_PRIME_SPUR_SUPPORT_03", "L3_PRIME_SPUR_SUPPORT_04", "L3_PRIME_SPUR_SUPPORT_05"]
const REQUIRED := ["V1_HEAVY_TRANSFER_SHAFT", "V2_HEAVY_TRANSFER_SHAFT", "L1_NORTH_SOUTH_THROUGH_ROAD", "L2_BUSINESS_DRONE_LAUNCH_PAD", "R1_ARMORED_DRIVE_RAMP_L1_L2", "R2_ARMORED_DRIVE_RAMP_B3_B2", "B3_PRIME_HEAVY_DEPLOYMENT_HALL", "P1_L3_HEAVY_LIFT_PLATFORM", "PRIME_DIRECT_SURFACE_ESCAPE_RAMP"]
const KINDS := {
	"L1_NORTH_SOUTH_THROUGH_ROAD": "road", "V1_HEAVY_TRANSFER_SHAFT": "cage", "L2_BUSINESS_DRONE_LAUNCH_PAD": "grate",
	"L3_FLIGHT_DECK": "deck", "R1_ARMORED_DRIVE_RAMP_L1_L2": "ramp", "STAIR_CORE_A": "core", "L1_ROAD_NORTH_GATE": "steel",
	"L2_DRONE_LAUNCH_SLOT_FRAME_W": "hazard", "L1_HUMAN_READINESS": "glass", "PRIME_ESCAPE_RAMP_WALL_W": "wall",
	"B3_R1_ARMORED_RAMP_LANDING": "floor", "L1_GROUND_DEFENSE_FLOOR": "floor", "SHELL_MAIN_RECTANGLE": "shell",
	"L3_LAUNCH_TAKEOFF_RUN": "runway", "V1_L2_HEAVY_LIFT_PLATFORM": "grate",
}
## v04 nodes whose triangles are wound inside out (measured; the plain view hides it by drawing both faces)
const INVERTED := ["L1_GROUND_DEFENSE_FLOOR", "L2_BUSINESS_AVIATION_FLOOR", "R1_ARMORED_DRIVE_RAMP_B1_L1", "R1_ARMORED_DRIVE_RAMP_B2_B1", "R1_ARMORED_DRIVE_RAMP_B3_B2", "R1_ARMORED_DRIVE_RAMP_L1_L2", "R2_ARMORED_DRIVE_RAMP_B1_L1", "R2_ARMORED_DRIVE_RAMP_B2_B1", "R2_ARMORED_DRIVE_RAMP_B3_B2", "R2_ARMORED_DRIVE_RAMP_L1_L2"]

var failures := 0
var passes := 0

func check(cond: bool, name: String) -> void:
	if cond:
		passes += 1
	else:
		failures += 1
		printerr("FAIL: " + name)

func _initialize() -> void:
	_run()

func _run() -> void:
	var raw := _raw_master()
	check(raw != null, "the v04 master loads")
	if raw == null:
		return _finish()
	var want := _snapshot(raw)
	check(want.size() == 121, "121 nodes: the scene root, world and 119 named geometry nodes (%d)" % want.size())

	var f: Node3D = Facility.new()
	root.add_child(f)
	await process_frame
	check(f.model != null, "the viewer loads the master")
	if f.model == null:
		return _finish()
	check(f.look == "real", "the realistic look is the default")
	var got := _snapshot(f.model)
	check(got.keys() == want.keys(), "same node names in the same order")
	var moved := []
	for n in want:
		if not got.has(n) or not (got[n].xf as Transform3D).is_equal_approx(want[n].xf) or got[n].parent != want[n].parent:
			moved.append(n)
	moved.erase(want.keys()[0])  # the generated root carries the uniform display scale
	check(moved.is_empty(), "no canonical node moved, rotated, rescaled or re-parented: %s" % [moved])
	check(f.model.scale.is_equal_approx(Vector3.ONE * Look.SCALE), "one uniform display scale on the generated root")
	for n in FORBIDDEN:
		check(not got.has(n), "forbidden %s stays absent" % n)
	for n in REQUIRED:
		check(got.has(n), "%s present" % n)

	# render meshes keep every vertex position; normals face out of every box
	var changed := []
	var inward := []
	for mi in f._source:
		var n := String(mi.name)
		var src: Mesh = f._source[mi]
		var rm: Mesh = f._render[n]
		if _positions(src) != _positions(rm):
			changed.append(n)
		if Look.box_of(src).size != Vector3.ZERO and not _outward(rm):
			inward.append(n)
		check(mi.mesh == rm, "%s draws its render copy in the realistic look" % n)
	check(changed.is_empty(), "every render mesh has exactly the master's vertex positions: %s" % [changed])
	check(inward.is_empty(), "every box renders with outward normals: %s" % [inward])
	check(f.inverted == INVERTED, "the inside-out v04 nodes are the ten known ones: %s" % [f.inverted])

	# kinds and textures
	for n in KINDS:
		check(f.kinds.get(n) == KINDS[n], "%s is %s (got %s)" % [n, KINDS[n], f.kinds.get(n)])
	check(Look.missing.is_empty(), "no missing textures: %s" % [Look.missing])
	for k in ["floor", "wall", "road", "steel", "grate"]:
		var m: StandardMaterial3D = Look.materials(f.quality)[k]
		check(m.albedo_texture != null and m.normal_texture != null and m.roughness_texture != null, "%s has colour, normal and roughness maps" % k)

	# the dressing lives beside the master, never inside it
	check(f.model.find_children("*", "MultiMeshInstance3D", true, false).is_empty(), "no dressing inside the master")
	check(f.model.find_children("*", "Light3D", true, false).is_empty(), "no lights inside the master")
	check(f.lights.size() > 0 and f.lights.size() <= 260, "interior lights within budget (%d)" % f.lights.size())

	# nine levels toggle, dressing with them
	for key in Facility.LEVELS:
		check(f.groups.has(key) and f.groups[key].size() > 0, "level %s has geometry" % key)
		var cb: CheckBox = f._toggles[key]
		cb.button_pressed = false
		check(f.groups[key].all(func(mi): return not mi.visible), "%s hides" % key)
		if f.dressing.has(key):
			check(not f.dressing[key][0].visible, "%s dressing hides with it" % key)
		cb.button_pressed = true
		check(f.groups[key].all(func(mi): return mi.visible), "%s shows again" % key)

	# B levels stay under the L1 datum
	var datum := Look.DATUM_Y * Look.SCALE + 0.01
	var above := []
	for key in ["B1", "B2", "B3", "B4", "B5"]:
		for mi in f.groups[key]:
			if (mi.global_transform * mi.get_aabb()).end.y > datum:
				above.append(String(mi.name))
	check(above.is_empty(), "no B-level node rises above the L1 datum: %s" % [above])

	# every view sets up, the plain look restores the master's own meshes
	for v in Facility.VIEWS:
		f.set_view(v)
		check(f.view == v, "view %s" % v)
	f.set_view("overview")
	f.set_look("plain")
	check(f._source.keys().all(func(mi): return mi.mesh == f._source[mi]), "plain look draws the master's own meshes")
	f.set_quality("low")
	f.set_look("real")
	check(f.quality == "low" and f.look == "real", "low preset applies")
	raw.free()
	f.queue_free()
	await process_frame
	_finish()

func _finish() -> void:
	print("PRIM3 Site 0 look tests: %d passed, %d failed" % [passes, failures])
	quit(1 if failures else 0)

func _raw_master() -> Node3D:
	var res_path := "res://assets/site0/" + Facility.MASTER
	var path := ProjectSettings.globalize_path(res_path) if FileAccess.file_exists(res_path) else ProjectSettings.globalize_path("res://").path_join("../../assets/3d/prim3-site0/" + Facility.MASTER).simplify_path()
	var doc := GLTFDocument.new()
	var st := GLTFState.new()
	if doc.append_from_file(path, st) != OK:
		return null
	return doc.generate_scene(st)

func _snapshot(r: Node) -> Dictionary:
	var out := {String(r.name): {"xf": (r as Node3D).transform, "parent": ""}}
	for n in r.find_children("*", "Node3D", true, false):
		out[String(n.name)] = {"xf": n.transform, "parent": String(n.get_parent().name)}
	return out

func _positions(m: Mesh) -> Array:
	var seen := {}
	for s in m.get_surface_count():
		for p in m.surface_get_arrays(s)[Mesh.ARRAY_VERTEX]:
			seen["%.5f,%.5f,%.5f" % [p.x, p.y, p.z]] = true
	var keys := seen.keys()
	keys.sort()
	return keys

func _outward(m: Mesh) -> bool:
	var c := m.get_aabb().get_center()
	for s in m.get_surface_count():
		var a := m.surface_get_arrays(s)
		var v: PackedVector3Array = a[Mesh.ARRAY_VERTEX]
		var nn: PackedVector3Array = a[Mesh.ARRAY_NORMAL]
		for t in range(0, v.size(), 3):
			var tc := (v[t] + v[t + 1] + v[t + 2]) / 3.0
			if nn[t].dot(tc - c) <= 0.0:
				return false
			# Godot's front face is clockwise seen from outside
			if (v[t + 1] - v[t]).cross(v[t + 2] - v[t]).dot(nn[t]) >= 0.0:
				return false
	return true
