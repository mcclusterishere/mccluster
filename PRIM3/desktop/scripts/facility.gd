extends Node3D
## Site 0 facility viewer: the canonical master (assets/3d/prim3-site0/PRIM3_Site0_Master_Facility_v04.glb)
## shown as it is, never edited. build.sh copies the master into res://assets/site0/ (checking its
## SHA-256 against the v04 manifest) so the exported game carries it; when the editor runs from a
## repository checkout without that copy, the file is read from the repository instead.
##
## Two looks. "real" (default) lays scripts/site0_look.gd over the master: render copies of each
## mesh with the same vertex positions plus normals, metre UVs and tangents, PBR materials by
## surface kind, a dressing layer (glazing, shaft cages, rails, paint, fixtures, interior lights,
## grade) kept outside the master's hierarchy, and a sky / sun / GI / post stack with High and Low
## presets. "plain" is the original vertex-colour view, kept for comparison and matched captures.
## Named views (VIEWS) give fixed cameras so before/after images use the same camera and FOV.

signal back

const UI := preload("res://scripts/ui.gd")
const Look := preload("res://scripts/site0_look.gd")
const MASTER := "PRIM3_Site0_Master_Facility_v04.glb"
const LEVELS := ["L4", "L3", "L2", "L1", "B1", "B2", "B3", "B4", "B5"]
const VIEWS := ["overview", "exterior", "section", "eye-L1", "eye-L2", "top-L4", "top-L3", "top-L2", "top-L1", "top-B1", "top-B2", "top-B3", "top-B4", "top-B5", "materials"]

var model: Node3D
var pivot: Node3D
var camera: Camera3D
var yaw := 0.6
var pitch := -0.5
var distance := 10.0
var center := Vector3.ZERO
var dragging := false
var groups := {}
var info: Label

var look := "real"
var quality := "high"
var view := "overview"
## level key -> dressing nodes that show and hide with that level's toggle
var dressing := {}
## node name -> surface kind; node name -> render mesh; MeshInstance3D -> the master's own mesh
var kinds := {}
var _render := {}
var _source := {}
## master nodes whose triangles face inwards (the old viewer hid this by drawing both sides)
var inverted: Array = []
var lights: Array = []
var fixtures: Array = []
var _env_nodes: Array = []
var _dress_root: Node3D
var _grade: MeshInstance3D
var _strip: Node3D
var _plain_mat: StandardMaterial3D
var _toggles := {}
var _overview := {}
var _look_btn: Button
var _quality_btn: Button
var _views_btn: OptionButton

func _ready() -> void:
	pivot = Node3D.new()
	add_child(pivot)
	camera = Camera3D.new()
	camera.near = 0.05
	camera.far = 20000
	camera.fov = 50
	pivot.add_child(camera)
	_build_hud()
	model = _load_master()
	if model == null:
		_set_look_env("plain")
		info.text = "The Site 0 master is not in this build. Run build.sh, which copies it in from assets/3d/prim3-site0/."
		return
	add_child(model)
	# one uniform display scale on the imported root, so light, fog and textures work in metres;
	# the canonical nodes keep their own transforms untouched
	model.scale = Vector3.ONE * Look.SCALE
	_group(model)
	var aabb := _aabb(model)
	center = aabb.get_center()
	distance = aabb.size.length() * 0.75
	_overview = {"center": center, "distance": distance, "yaw": yaw, "pitch": pitch}
	_build_level_toggles()
	_build_controls()
	set_look(look)
	set_view("overview")

func _load_master() -> Node3D:
	var res_path := "res://assets/site0/" + MASTER
	if ResourceLoader.exists(res_path):
		var scene = load(res_path)
		if scene is PackedScene:
			return scene.instantiate()
	var repo_path := ProjectSettings.globalize_path("res://").path_join("../../assets/3d/prim3-site0/" + MASTER).simplify_path()
	if not FileAccess.file_exists(repo_path):
		return null
	var doc := GLTFDocument.new()
	var st := GLTFState.new()
	if doc.append_from_file(repo_path, st) != OK:
		return null
	return doc.generate_scene(st)

## --prim3-look=real|plain --prim3-quality=high|low --prim3-view=<one of VIEWS>
func apply_args(args: PackedStringArray) -> void:
	for a in args:
		if a.begins_with("--prim3-quality="):
			quality = a.get_slice("=", 1)
		elif a.begins_with("--prim3-look="):
			look = a.get_slice("=", 1)
	if model == null:
		return
	set_look(look)
	for a in args:
		if a.begins_with("--prim3-view="):
			set_view(a.get_slice("=", 1))

# ---------------------------------------------------------------- looks

func set_look(name: String) -> void:
	look = "plain" if name == "plain" else "real"
	_set_look_env(look)
	if look == "plain":
		_paint_plain()
	else:
		_paint_real()
	if _dress_root:
		_dress_root.visible = look == "real"
	_sync_dressing()
	_update_info()
	if _look_btn:
		_look_btn.text = "Look: " + ("Realistic" if look == "real" else "Plain")
	if _quality_btn:
		_quality_btn.text = "Quality: " + quality.capitalize()
		_quality_btn.disabled = look == "plain"

func set_quality(q: String) -> void:
	quality = "low" if q == "low" else "high"
	set_look(look)

func _set_look_env(which: String) -> void:
	for n in _env_nodes:
		n.queue_free()
	_env_nodes.clear()
	if which == "plain":
		# the original viewer's light, unchanged
		var env := WorldEnvironment.new()
		var e := Environment.new()
		e.background_mode = Environment.BG_COLOR
		e.background_color = Color(0.04, 0.045, 0.06)
		e.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
		e.ambient_light_color = Color(0.7, 0.72, 0.78)
		e.ambient_light_energy = 0.7
		env.environment = e
		add_child(env)
		var sun := DirectionalLight3D.new()
		sun.rotation_degrees = Vector3(-50, -30, 0)
		add_child(sun)
		_env_nodes = [env, sun]
		var vp := get_viewport()
		vp.msaa_3d = Viewport.MSAA_4X
		vp.screen_space_aa = Viewport.SCREEN_SPACE_AA_FXAA
		vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_BILINEAR
		vp.scaling_3d_scale = 1.0
		return
	var env_set := Look.environment(quality)
	for k in ["world", "sun", "fill"]:
		add_child(env_set[k])
		_env_nodes.append(env_set[k])
	Look.apply_viewport(get_viewport(), env_set.high)
	for i in lights.size():
		lights[i].visible = env_set.high or i % 2 == 0

## The master carries no materials; show its vertex colours where it has them.
func _paint_plain() -> void:
	if _plain_mat == null:
		_plain_mat = StandardMaterial3D.new()
		_plain_mat.vertex_color_use_as_albedo = true
		_plain_mat.albedo_color = Color(0.9, 0.92, 0.95)
		_plain_mat.roughness = 0.9
		_plain_mat.cull_mode = BaseMaterial3D.CULL_DISABLED
	for mi in _source:
		mi.mesh = _source[mi]
		mi.material_override = _plain_mat
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON

func _paint_real() -> void:
	var mats := Look.materials(quality)
	if _render.is_empty():
		_build_render_meshes()
	for mi in _source:
		var k: String = kinds[String(mi.name)]
		mi.mesh = _render[String(mi.name)]
		mi.material_override = mats[k]
		var see_through := k == "glass" or k == "cage"
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF if see_through else GeometryInstance3D.SHADOW_CASTING_SETTING_ON
	if _dress_root == null:
		_build_dressing(mats)
	if _strip == null:
		_build_strip(mats)

func _build_render_meshes() -> void:
	var to_model := model.global_transform.affine_inverse()
	var signs := {}
	for mi in _source:
		var r := Look.render_mesh(_source[mi], to_model * mi.global_transform)
		_render[String(mi.name)] = r.mesh
		signs[String(mi.name)] = r.sign
	# the master's majority winding is the convention; the rest were authored inside out
	var pos := signs.values().filter(func(s): return s > 0).size()
	var majority := 1.0 if pos * 2 > signs.size() else -1.0
	inverted = signs.keys().filter(func(n): return signs[n] != majority)
	inverted.sort()

# ---------------------------------------------------------------- dressing

func _dress(level: String) -> Node3D:
	if not dressing.has(level):
		var n := Node3D.new()
		n.name = "Dress_" + level
		_dress_root.add_child(n)
		dressing[level] = [n]
	return dressing[level][0]

func _build_dressing(mats: Dictionary) -> void:
	_dress_root = Node3D.new()
	_dress_root.name = "Site0Dressing"
	add_child(_dress_root)
	var S := Look.SCALE
	var per := {}  # level -> {list name -> items}
	var add := func(level: String, list: String, items: Array) -> void:
		if not per.has(level):
			per[level] = {}
		if not per[level].has(list):
			per[level][list] = []
		per[level][list].append_array(items)
	for mi in _source:
		var n := String(mi.name)
		var k: String = kinds[n]
		var level := Look.level_of(n)
		var box: AABB = Look.box_of(_source[mi])
		var b: AABB = mi.global_transform * mi.get_aabb()
		if k == "glass" and box.size != Vector3.ZERO:
			add.call(level, "mullion", Look.edge_members(b, 0.5))
			add.call(level, "mullion", Look.glazing_grid(b, 10.0, 9.0, 0.3))
		elif k == "cage" and box.size != Vector3.ZERO:
			add.call(level, "cage", Look.edge_members(b, 1.6))
			for y in Look._ticks(b.position.y, b.end.y, 14.0):
				var ring := AABB(Vector3(b.position.x, y - 0.4, b.position.z), Vector3(b.size.x, 0.8, b.size.z))
				for e in Look.edge_members(ring, 0.9):
					if e[1].y < 1.0:
						add.call(level, "cage", [e])
			add.call(level, "cage", Look.glazing_grid(b, 12.0, 1e9, 0.9))
		elif k == "grate":
			add.call(level, "hazard", _border(b, 1.1, b.end.y + 0.03, 0.06))
		elif k == "road":
			add.call(level, "paint", _lane_paint(b, true))
		elif k == "runway":
			add.call(level, "paint", _lane_paint(b, false))
			var edge := []
			var green := []
			for x in Look._ticks(b.position.x, b.end.x, 30.0):
				for z in [b.position.z + 1.0, b.end.z - 1.0]:
					edge.append([Vector3(x, b.end.y + 0.15, z), Vector3(0.5, 0.3, 0.5)])
			for z in Look._ticks(b.position.z, b.end.z, 4.0):
				for x in [b.position.x + 0.8, b.end.x - 0.8]:
					green.append([Vector3(x, b.end.y + 0.15, z), Vector3(0.5, 0.3, 0.5)])
			add.call(level, "edge_light", edge)
			add.call(level, "edge_green", green)
		elif n.ends_with("_BRIDGE"):
			add.call(level, "rail", _rails(b))
		elif k == "shell":
			add.call(level, "facade", _ribbons(b))
	# the L2 void edge: a painted safety line on the plate round the opening
	var hole := AABB(Vector3(-Look.HOLE_X, 0, -Look.HOLE_Z) * S, Vector3(Look.HOLE_X * 2, 0, Look.HOLE_Z * 2) * S)
	add.call("L2", "hazard", _border(hole.grow(0.9), 0.9, Look.STOREY.L2[0] * S + 0.03, 0.05))
	# ceiling fixtures and the lights they stand for, per storey
	for level in Look.STOREY:
		_storey_lights(level, add)
	for level in per:
		var parent := _dress(level)
		for list in per[level]:
			var shadows: bool = list == "cage" or list == "rail"
			var mat: Material = mats.get(list, mats.mullion)
			if list == "cage":
				mat = mats.cage_steel
			elif list == "facade":
				mat = mats.facade_glass
			Look.boxes(parent, level + "_" + list, mat, per[level][list], shadows)
	for level in dressing:
		for l in dressing[level][0].find_children("*", "OmniLight3D", true, false):
			lights.append(l)
		var fx = dressing[level][0].get_node_or_null(level + "_fixture")
		if fx:
			fixtures.append(fx)
	# grade at the L1 datum, never under it; the B levels stay underground
	_grade = _grade_mesh(mats.ground)
	_dress_root.add_child(_grade)

func _storey_lights(level: String, add: Callable) -> void:
	var S := Look.SCALE
	var floor_y: float = Look.STOREY[level][0] * S
	var ceil_y: float = Look.STOREY[level][1] * S
	var half_x := 0.68 * S
	var half_z := 0.41 * S
	var fixtures := []
	var hang := ceil_y - 0.5
	for x in Look._ticks(-half_x, half_x, 22.0):
		for z in Look._ticks(-half_z, half_z, 11.0):
			if level == "L1" and Look.in_hole(x, z, 4.0):
				continue
			fixtures.append([Vector3(x, hang, z), Vector3(8.0, 0.25, 0.45)])
	add.call(level, "fixture", fixtures)
	var parent := _dress(level)
	var warm := Color(1.0, 0.83, 0.64)
	var height := ceil_y - floor_y
	for x in Look._ticks(-half_x, half_x, 62.0):
		for z in Look._ticks(-half_z, half_z, 56.0):
			if level == "L1" and Look.in_hole(x, z, 4.0):
				continue
			parent.add_child(Look.ceiling_light(Vector3(x, ceil_y - height * 0.22, z), warm, 4.5, height * 2.4))
	# a cooler key light over each lift mouth on the two open levels
	if level == "L1" or level == "L2":
		for x in [-0.13 * S, 0.13 * S]:
			var l := Look.ceiling_light(Vector3(x, ceil_y - 2.0, 0), Color(0.82, 0.9, 1.0), 4.0, height * 2.0)
			parent.add_child(l)

## A flat border band of width w round the top of b (metres), at height y.
func _border(b: AABB, w: float, y: float, t: float) -> Array:
	var c := b.get_center()
	return [
		[Vector3(c.x, y, b.position.z + w / 2), Vector3(b.size.x, t, w)],
		[Vector3(c.x, y, b.end.z - w / 2), Vector3(b.size.x, t, w)],
		[Vector3(b.position.x + w / 2, y, c.z), Vector3(w, t, b.size.z - 2 * w)],
		[Vector3(b.end.x - w / 2, y, c.z), Vector3(w, t, b.size.z - 2 * w)],
	]

## Lane paint: the L1 road runs north-south, the L3 runways east-west.
func _lane_paint(b: AABB, along_z: bool) -> Array:
	var out := []
	var y := b.end.y + 0.02
	var c := b.get_center()
	if along_z:
		for z in Look._ticks(b.position.z, b.end.z, 12.0):
			for x in [c.x - 7.0, c.x + 7.0]:
				out.append([Vector3(x, y, z), Vector3(0.2, 0.02, 6.0)])
		for x in [c.x - 21.0, c.x + 21.0]:
			out.append([Vector3(x, y, c.z), Vector3(0.25, 0.02, b.size.z - 4.0)])
		out.append([Vector3(c.x, y, c.z), Vector3(0.18, 0.02, b.size.z - 4.0)])
		out.append([Vector3(c.x + 0.4, y, c.z), Vector3(0.18, 0.02, b.size.z - 4.0)])
	else:
		for x in Look._ticks(b.position.x + 40.0, b.end.x - 40.0, 30.0):
			out.append([Vector3(x, y, c.z), Vector3(18.0, 0.02, 0.9)])
		for z in [b.position.z + 2.0, b.end.z - 2.0]:
			out.append([Vector3(c.x, y, z), Vector3(b.size.x - 4.0, 0.02, 0.6)])
		for end in [b.position.x + 12.0, b.end.x - 12.0]:
			for z in Look._ticks(b.position.z + 4.0, b.end.z - 4.0, 3.2):
				out.append([Vector3(end, y, z), Vector3(18.0, 0.02, 1.6)])
	return out

## Handrails on both long sides of a bridge deck: posts every 2.4 m, top and mid rail.
func _rails(b: AABB) -> Array:
	var out := []
	var long_x := b.size.x >= b.size.z
	var y := b.end.y
	var sides := [b.position.z + 0.2, b.end.z - 0.2] if long_x else [b.position.x + 0.2, b.end.x - 0.2]
	var a0 := b.position.x if long_x else b.position.z
	var a1 := b.end.x if long_x else b.end.z
	var mid := (a0 + a1) / 2
	var length := a1 - a0
	for s in sides:
		for a in Look._ticks(a0, a1, 2.4):
			out.append([Vector3(a, y + 0.55, s) if long_x else Vector3(s, y + 0.55, a), Vector3(0.06, 1.1, 0.06)])
		for h in [1.1, 0.55]:
			var p := Vector3(mid, y + h, s) if long_x else Vector3(s, y + h, mid)
			out.append([p, Vector3(length, 0.05, 0.05) if long_x else Vector3(0.05, 0.05, length)])
	return out

## Ribbon glazing on the four facades of the shell at the L1 and L2 storeys, with mullions.
func _ribbons(b: AABB) -> Array:
	var S := Look.SCALE
	var out := []
	var proud := 0.35
	for band in [[0.160, 0.245], [0.290, 0.360]]:
		var y0: float = band[0] * S
		var y1: float = band[1] * S
		var yc := (y0 + y1) / 2
		var h := y1 - y0
		for z in [b.position.z - proud / 2, b.end.z + proud / 2]:
			out.append([Vector3(b.get_center().x, yc, z), Vector3(b.size.x, h, proud)])
		for x in [b.position.x - proud / 2, b.end.x + proud / 2]:
			out.append([Vector3(x, yc, b.get_center().z), Vector3(proud, h, b.size.z)])
	return out

func _grade_mesh(mat: Material) -> MeshInstance3D:
	var y := Look.DATUM_Y * Look.SCALE - 0.02
	var r := 3200.0
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var corners := [Vector3(-r, y, -r), Vector3(r, y, -r), Vector3(r, y, r), Vector3(-r, y, r)]
	for i in [0, 1, 2, 0, 2, 3]:
		var p: Vector3 = corners[i]
		st.set_normal(Vector3.UP)
		st.set_uv(Vector2(p.x, -p.z))
		st.set_uv2(Vector2(p.x, -p.z))
		st.add_vertex(p)
	st.generate_tangents()
	var mi := MeshInstance3D.new()
	mi.name = "Grade"
	mi.mesh = st.commit()
	mi.material_override = mat
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	return mi

## A material strip: one 10 m sample per surface kind, north of the site, for close-ups.
func _build_strip(mats: Dictionary) -> void:
	_strip = Node3D.new()
	_strip.name = "MaterialStrip"
	_strip.visible = false
	add_child(_strip)
	var order := ["floor", "wall", "core", "road", "deck", "ramp", "steel", "grate", "hazard", "glass"]
	var cube := BoxMesh.new()
	cube.size = Vector3.ONE * (10.0 / Look.SCALE)
	var rm: Mesh = Look.render_mesh(cube, Transform3D.IDENTITY).mesh
	var y := Look.DATUM_Y * Look.SCALE + 5.0
	for i in order.size():
		var mi := MeshInstance3D.new()
		mi.mesh = rm
		mi.scale = Vector3.ONE * Look.SCALE
		mi.position = Vector3((i - (order.size() - 1) / 2.0) * 14.0, y, 1400.0)
		mi.material_override = mats[order[i]]
		_strip.add_child(mi)
		var lab := Label3D.new()
		lab.text = order[i]
		lab.font_size = 96
		lab.pixel_size = 0.02
		lab.position = mi.position + Vector3(0, -3.6, -5.2)
		lab.billboard = BaseMaterial3D.BILLBOARD_FIXED_Y
		lab.modulate = Color(0.95, 0.95, 0.95)
		lab.outline_size = 12
		_strip.add_child(lab)

# ---------------------------------------------------------------- views

func set_view(v: String) -> void:
	if not VIEWS.has(v):
		push_warning("unknown view " + v)
		return
	view = v
	if _views_btn:
		_views_btn.select(VIEWS.find(v))
	var S := Look.SCALE
	camera.projection = Camera3D.PROJECTION_PERSPECTIVE
	camera.fov = 50
	model.visible = v != "materials"
	if _strip:
		_strip.visible = v == "materials"
	_set_section_culling(v == "section")
	if _dress_root:
		_dress_root.visible = look == "real"
	_sync_dressing()
	# plans and the section are measured drawings: no aerial haze, no ceiling fixtures over the plan
	var drawing := v.begins_with("top-") or v == "section"
	for fx in fixtures:
		fx.visible = not v.begins_with("top-")
	for n in _env_nodes:
		if n is WorldEnvironment and look == "real":
			n.environment.fog_enabled = not drawing
			n.environment.volumetric_fog_enabled = not drawing and quality == "high" and n.environment.sdfgi_enabled
	if v.begins_with("top-"):
		var level := v.substr(4)
		_isolate(level)
		center = Vector3(0, Look.STOREY.get(level, [0.42, 0.42])[0] * S, 0)
		yaw = PI
		pitch = -PI / 2
		distance = 1200.0
		camera.projection = Camera3D.PROJECTION_ORTHOGONAL
		camera.size = 0.92 * 1.2 * S
		camera.near = 1.0
		camera.far = 2600.0
		_place()
		return
	_show_toggled()
	match v:
		"overview":
			center = _overview.center
			distance = _overview.distance
			yaw = _overview.yaw
			pitch = _overview.pitch
		"exterior":
			center = Vector3(0.0, 0.22, -0.05) * S
			yaw = 0.72
			pitch = -0.28
			distance = 1.75 * S
		"section":
			center = Vector3(0.0, 0.15, -0.08) * S
			yaw = PI / 2
			pitch = 0.0
			distance = 1500.0
			camera.projection = Camera3D.PROJECTION_ORTHOGONAL
			camera.size = 1.42 * S
			camera.near = distance
			camera.far = distance * 3
			if _grade:
				_grade.visible = false
			_place()
			return
		"eye-L1":
			_look_from(Vector3(0.175, 0.17, -0.385) * S + Vector3(0, 1.75, 0), Vector3(-0.05, 0.20, 0.10) * S)
		"eye-L2":
			_look_from(Vector3(-0.25, 0.28, -0.02) * S + Vector3(0, 1.75, 0), Vector3(0.12, 0.19, 0.06) * S)
		"materials":
			# from the south, so the late sun lights the sample faces
			center = Vector3(14.0, Look.DATUM_Y * S + 5.0, 1400.0)
			yaw = PI
			pitch = -0.12
			distance = 110.0
			for key in dressing:
				dressing[key][0].visible = false
	camera.near = 0.08 if v.begins_with("eye-") else maxf(0.1, distance * 0.002)
	camera.far = maxf(8000.0, distance * 20)
	_place()

func _look_from(eye: Vector3, target: Vector3) -> void:
	var d := eye - target
	center = target
	distance = d.length()
	var dir := d / distance
	yaw = atan2(dir.x, dir.z)
	pitch = -asin(dir.y)

func _isolate(level: String) -> void:
	for key in groups:
		var on: bool = key == level
		for mi in groups[key]:
			if key == "Shared":
				var k: String = kinds[String(mi.name)]
				on = k == "core" or k == "cage"
			mi.visible = on
	for key in dressing:
		dressing[key][0].visible = key == level and look == "real"
	if _grade:
		_grade.visible = false

func _show_toggled() -> void:
	for key in groups:
		var on: bool = _toggles[key].button_pressed if _toggles.has(key) else true
		for mi in groups[key]:
			mi.visible = on
	_sync_dressing()

func _sync_dressing() -> void:
	for key in dressing:
		var on: bool = _toggles[key].button_pressed if _toggles.has(key) else true
		dressing[key][0].visible = on and look == "real"
	if _grade:
		var g: bool = _toggles["Grade"].button_pressed if _toggles.has("Grade") else true
		_grade.visible = g and look == "real" and view != "section"

## In the section the cut boxes are open, so draw both faces while it is shown.
func _set_section_culling(on: bool) -> void:
	if look != "real":
		return
	var mats := Look.materials(quality)
	for k in ["floor", "wall", "core", "shell", "road", "deck", "runway", "ramp", "steel", "grate"]:
		(mats[k] as StandardMaterial3D).cull_mode = BaseMaterial3D.CULL_DISABLED if on else BaseMaterial3D.CULL_BACK

# ---------------------------------------------------------------- model bookkeeping

func _aabb(n: Node) -> AABB:
	var box := AABB()
	var first := true
	for mi in n.find_children("*", "MeshInstance3D", true, false):
		var b: AABB = mi.global_transform * mi.get_aabb()
		if first:
			box = b
			first = false
		else:
			box = box.merge(b)
	return box

func _count(n: Node) -> int:
	return n.find_children("*", "Node3D", true, false).size()

func _level_of(name: String) -> String:
	return Look.level_of(name)

func _group(n: Node) -> void:
	for c in n.find_children("*", "MeshInstance3D", true, false):
		var owner_node: Node = c
		var key := "Shared"
		while owner_node and owner_node != model:
			var k := _level_of(String(owner_node.name))
			if k != "Shared":
				key = k
				break
			owner_node = owner_node.get_parent()
		if not groups.has(key):
			groups[key] = []
		groups[key].append(c)
		_source[c] = c.mesh
		kinds[String(c.name)] = Look.kind_of(String(c.name))

func _update_info() -> void:
	if info == null or model == null:
		return
	var t := "Canonical master v04 · %d named nodes · " % _count(model)
	if look == "real":
		t += "realistic look, %s quality" % quality
		if not Look.missing.is_empty():
			t += " · %d textures missing (run build.sh --sync)" % Look.missing.size()
	else:
		t += "plain look"
	info.text = t + " · drag to orbit, wheel to zoom"

# ---------------------------------------------------------------- HUD

func _build_hud() -> void:
	var hud := CanvasLayer.new()
	add_child(hud)
	var top := UI.panel()
	top.set_anchors_and_offsets_preset(Control.PRESET_TOP_WIDE)
	top.offset_left = 16
	top.offset_right = -16
	top.offset_top = 12
	hud.add_child(top)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 20)
	top.add_child(row)
	row.add_child(UI.label("SITE 0 · Ground Zero", 22))
	info = UI.label("", 15, UI.MUTED)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(info)
	var b := UI.button("Back (Esc)", 15)
	b.pressed.connect(func(): back.emit())
	row.add_child(b)
	var side := UI.panel()
	side.name = "Levels"
	side.position = Vector2(16, 84)
	hud.add_child(side)
	var col := VBoxContainer.new()
	col.name = "Col"
	side.add_child(col)
	col.add_child(UI.label("LEVELS", 14, UI.MUTED))
	set_meta("level_col", col)

func _build_level_toggles() -> void:
	var col: VBoxContainer = get_meta("level_col")
	for key in LEVELS + ["Shared"]:
		if not groups.has(key):
			continue
		var cb := CheckBox.new()
		cb.text = "%s  (%d)" % [key, groups[key].size()]
		cb.button_pressed = true
		cb.add_theme_font_size_override("font_size", 16)
		var k: String = key
		cb.toggled.connect(func(on):
			for mi in groups[k]:
				mi.visible = on
			if dressing.has(k):
				dressing[k][0].visible = on and look == "real")
		col.add_child(cb)
		_toggles[key] = cb
	var g := CheckBox.new()
	g.text = "Grade"
	g.button_pressed = true
	g.add_theme_font_size_override("font_size", 16)
	g.toggled.connect(func(_on): _sync_dressing())
	col.add_child(g)
	_toggles["Grade"] = g

func _build_controls() -> void:
	var col: VBoxContainer = get_meta("level_col")
	col.add_child(UI.spacer(8))
	_look_btn = UI.button("Look", 14)
	_look_btn.pressed.connect(func(): set_look("plain" if look == "real" else "real"))
	col.add_child(_look_btn)
	_quality_btn = UI.button("Quality", 14)
	_quality_btn.pressed.connect(func(): set_quality("low" if quality == "high" else "high"))
	col.add_child(_quality_btn)
	col.add_child(UI.spacer(6))
	col.add_child(UI.label("VIEWS", 14, UI.MUTED))
	var views := OptionButton.new()
	for v in VIEWS:
		views.add_item(v)
	views.add_theme_font_size_override("font_size", 14)
	views.item_selected.connect(func(i): set_view(VIEWS[i]))
	col.add_child(views)
	_views_btn = views

func _place() -> void:
	pivot.position = center
	pivot.rotation = Vector3(pitch, yaw, 0)
	camera.position = Vector3(0, 0, distance)
	# shadows follow the camera: enough range for the frame, no more
	for n in _env_nodes:
		if n is DirectionalLight3D and n.shadow_enabled and n.name == "Sun":
			var reach := distance * 1.6 if camera.projection == Camera3D.PROJECTION_PERSPECTIVE else camera.size * 2.5 + distance
			n.directional_shadow_max_distance = clampf(reach, 120.0, 4000.0)

func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:
		back.emit()
	elif event is InputEventMouseButton:
		if event.button_index == MOUSE_BUTTON_LEFT or event.button_index == MOUSE_BUTTON_RIGHT:
			dragging = event.pressed
		elif event.pressed and event.button_index == MOUSE_BUTTON_WHEEL_UP:
			if camera.projection == Camera3D.PROJECTION_ORTHOGONAL:
				camera.size *= 0.9
			else:
				distance *= 0.9
			_place()
		elif event.pressed and event.button_index == MOUSE_BUTTON_WHEEL_DOWN:
			if camera.projection == Camera3D.PROJECTION_ORTHOGONAL:
				camera.size *= 1.1
			else:
				distance *= 1.1
			_place()
	elif event is InputEventMouseMotion and dragging:
		yaw -= event.relative.x * 0.006
		pitch = clampf(pitch - event.relative.y * 0.006, -1.57, 0.4)
		_place()
