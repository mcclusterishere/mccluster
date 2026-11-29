class_name Prim3Site0Look
extends RefCounted
## The realistic look for the Site 0 facility viewer.
##
## The canonical master (PRIM3_Site0_Master_Facility_v04.glb) is never edited. Everything here is
## presentation laid over it at run time:
##   * each master mesh gets a render copy with the SAME vertex positions, but flat outward normals,
##     metre-scaled box-projected UVs and tangents, so PBR maps tile at a believable density;
##   * one shared PBR material per surface kind (concrete, road, deck, painted steel, grating,
##     hazard paint, glass), from the CC0 Poly Haven sets in assets/3d/prim3-tactics/pbr;
##   * a separate dressing layer (mullions, cage members, rails, paint, light fixtures, interior
##     lights, the grade) that is never parented into the master's hierarchy;
##   * a physically based sky, sun, GI and post-processing stack, with High and Low presets.
## The kind of a node is read from its canonical name; nothing is moved, scaled per node, merged
## or renamed. Display scale is uniform (SCALE) so lights, fog and textures work in metres.

## Model units to metres: the figure AGENTS.md measures the fitted shell and levels at.
const SCALE := 273.0
const PBR := "res://assets/web/tactics/pbr/"
const LEVELS := ["L4", "L3", "L2", "L1", "B1", "B2", "B3", "B4", "B5"]
## The L1/L2 central void, in model units (tools/carve_l1_l2_void.py HOLE_X / HOLE_Z).
const HOLE_X := 0.220
const HOLE_Z := 0.110
## L1 datum (bottom of L1) in model units; grade sits here. AGENTS.md: never translate the model.
const DATUM_Y := 0.130

## Slab tops and the underside of the plate above, per level (model units, measured from v04).
const STOREY := {
	"L2": [0.280, 0.370], "L1": [0.150, 0.260],
	"B1": [0.013, 0.130], "B2": [-0.108, -0.013], "B3": [-0.228, -0.132],
	"B4": [-0.347, -0.252], "B5": [-0.468, -0.373],
}

static var missing: Array = []
static var _tex := {}
static var _mats := {}
static var _quality := ""

# ---------------------------------------------------------------- classification

## The surface kind of a canonical node, read from its name. Order matters.
static func kind_of(node_name: String) -> String:
	var n := node_name.to_upper()
	if n == "SHELL_MAIN_RECTANGLE":
		return "shell"
	if n.contains("THROUGH_ROAD"):
		return "road"
	if n.contains("TAKEOFF_RUN") or n.contains("LANDING_LANE") or n.contains("MERGE_LANE") or n.contains("ESCAPE_STRIP"):
		return "runway"
	if n.contains("FRAME"):
		return "hazard"
	if n.contains("PLATFORM") or n.contains("TRANSFER_PAD") or n.contains("LAUNCH_PAD"):
		return "grate"
	if n.ends_with("_SHAFT"):
		return "cage"
	if n.contains("STAIR_CORE") or n.contains("ELEVATOR") or n.contains("VERTICAL_CORE"):
		return "core"
	if n.contains("GATE") or n.contains("PORTAL") or n.contains("BLAST_LOCK"):
		return "steel"
	if n.contains("RAMP_WALL") or n.contains("TUNNEL"):
		return "wall"
	if n.contains("LANDING") or n.contains("APRON") or n.contains("GALLERY") or n.contains("BRIDGE") or n.contains("PEDESTAL"):
		return "floor"
	if n.contains("RAMP"):
		return "ramp"
	if n == "L3_FLIGHT_DECK":
		return "deck"
	if n.contains("_FLOOR") or n.contains("DECK"):
		return "floor"
	return "glass"

static func level_of(node_name: String) -> String:
	for l in LEVELS:
		if node_name.begins_with(l + "_") or node_name == l:
			return l
	return "Shared"

# ---------------------------------------------------------------- textures and materials

static func tex(name: String) -> Texture2D:
	if _tex.has(name):
		return _tex[name]
	var path := PBR + name + ".jpg"
	var t: Texture2D = load(path) if ResourceLoader.exists(path) else null
	if t == null and not missing.has(path):
		missing.append(path)
	_tex[name] = t
	return t

static func _pbr(set_name: String, tile_m: float, tint: Color, rough := 1.0, metal := 0.0, normal := 1.0) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.resource_name = set_name
	m.albedo_color = tint
	m.metallic = metal
	m.roughness = rough
	m.texture_filter = BaseMaterial3D.TEXTURE_FILTER_LINEAR_WITH_MIPMAPS_ANISOTROPIC
	m.uv1_scale = Vector3(1.0 / tile_m, 1.0 / tile_m, 1.0)
	var d := tex(set_name + "_diff")
	if d:
		m.albedo_texture = d
	var nm := tex(set_name + "_nor_gl")
	if nm:
		m.normal_enabled = true
		m.normal_texture = nm
		m.normal_scale = normal
	var r := tex(set_name + "_rough")
	if r:
		m.roughness_texture = r
	return m

static func _flat(c: Color, rough: float, metal := 0.0) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.roughness = rough
	m.metallic = metal
	return m

## Diagonal safety stripes, made in code (no image asset): amber and near-black, 45 degrees.
static func _hazard_texture() -> Texture2D:
	var img := Image.create(128, 128, true, Image.FORMAT_RGB8)
	var amber := Color(0.93, 0.66, 0.08)
	var black := Color(0.05, 0.05, 0.05)
	for y in 128:
		for x in 128:
			img.set_pixel(x, y, amber if ((x + y) / 32) % 2 == 0 else black)
	img.generate_mipmaps()
	return ImageTexture.create_from_image(img)

## The shared material library. One material per kind, so the whole facility is a handful of
## pipelines and the renderer can batch by material.
static func materials(quality: String) -> Dictionary:
	if not _mats.is_empty() and _quality == quality:
		return _mats
	_quality = quality
	var M := {}
	# polished, worn concrete for floor plates, galleries, aprons and bridges
	M.floor = _pbr("concrete_floor_worn_001", 4.0, Color(0.86, 0.84, 0.80), 0.82, 0.0, 0.8)
	# board-formed concrete for walls, cores and the shell
	M.wall = _pbr("concrete_wall_006", 6.0, Color(0.78, 0.78, 0.76), 1.0, 0.0, 1.0)
	M.core = _pbr("concrete_wall_006", 5.0, Color(0.62, 0.63, 0.64), 1.0, 0.0, 1.0)
	M.shell = _pbr("concrete_wall_006", 9.0, Color(0.70, 0.71, 0.72), 1.0, 0.0, 0.9)
	# vehicle surfaces: the L1 road, the L3 deck and runways, the ramps
	M.road = _pbr("asphalt_02", 7.0, Color(0.55, 0.55, 0.56), 1.0, 0.0, 1.0)
	M.deck = _pbr("asphalt_02", 9.0, Color(0.42, 0.43, 0.45), 1.0, 0.0, 0.9)
	M.runway = _pbr("asphalt_02", 7.0, Color(0.30, 0.31, 0.32), 1.0, 0.0, 0.9)
	M.ramp = _pbr("concrete_floor_worn_001", 3.0, Color(0.58, 0.58, 0.57), 0.95, 0.0, 1.2)
	# painted steel: gates, portals, blast locks
	M.steel = _pbr("corrugated_iron_02", 3.0, Color(0.36, 0.40, 0.44), 0.75, 0.55, 1.0)
	# open steel grating on lift platforms and pads, its rust tone cooled toward grey steel
	M.grate = _pbr("metal_grate_rusty", 2.0, Color(0.55, 0.62, 0.72), 0.85, 0.75, 1.0)
	# hazard paint on slot and aperture frames, world-triplanar so stripes never stretch
	var hz := StandardMaterial3D.new()
	hz.albedo_texture = _hazard_texture()
	hz.uv1_triplanar = true
	hz.uv1_world_triplanar = true
	hz.uv1_scale = Vector3.ONE / 2.4
	hz.roughness = 0.55
	hz.metallic = 0.2
	M.hazard = hz
	# programme rooms are glazed volumes: you see the room and the plate through it
	var g := StandardMaterial3D.new()
	g.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	g.albedo_color = Color(0.62, 0.74, 0.80, 0.16)
	g.roughness = 0.06
	g.metallic = 0.1
	g.metallic_specular = 0.7
	g.cull_mode = BaseMaterial3D.CULL_BACK
	M.glass = g
	# heavy-lift shafts: a faint enclosure; the steel cage that reads is in the dressing
	var cg := g.duplicate() as StandardMaterial3D
	cg.albedo_color = Color(0.28, 0.32, 0.36, 0.10)
	M.cage = cg
	# dressing
	M.mullion = _flat(Color(0.12, 0.13, 0.14), 0.4, 0.8)
	M.cage_steel = _flat(Color(0.30, 0.33, 0.36), 0.5, 0.85)
	M.rail = _flat(Color(0.55, 0.57, 0.6), 0.35, 0.9)
	M.paint = _flat(Color(0.86, 0.86, 0.82), 0.7)
	M.paint_amber = _flat(Color(0.95, 0.68, 0.10), 0.6)
	var glaze := g.duplicate() as StandardMaterial3D
	glaze.albedo_color = Color(0.10, 0.14, 0.17, 0.78)
	glaze.roughness = 0.03
	glaze.metallic = 0.6
	M.facade_glass = glaze
	M.fixture = _emissive(Color(1.0, 0.86, 0.68), 7.0)
	M.fixture_cool = _emissive(Color(0.78, 0.88, 1.0), 6.0)
	M.edge_light = _emissive(Color(0.85, 0.92, 1.0), 9.0)
	M.edge_green = _emissive(Color(0.35, 1.0, 0.5), 9.0)
	M.ground = _ground_material()
	# solid surfaces are closed boxes with outward normals: draw front faces only
	for k in ["floor", "wall", "core", "shell", "road", "deck", "runway", "ramp", "steel", "grate"]:
		(M[k] as StandardMaterial3D).cull_mode = BaseMaterial3D.CULL_BACK
	_mats = M
	return M

static func _emissive(c: Color, energy: float) -> StandardMaterial3D:
	var m := StandardMaterial3D.new()
	m.albedo_color = c
	m.emission_enabled = true
	m.emission = c
	m.emission_energy_multiplier = energy
	m.roughness = 0.4
	return m

## The grade: pavement at 8 m, broken up by a second concrete layer at ~110 m on UV2 so the
## tiling never reads from the air.
static func _ground_material() -> StandardMaterial3D:
	var m := _pbr("concrete_pavement", 8.0, Color(0.62, 0.61, 0.58), 1.0, 0.0, 0.7)
	var d := tex("concrete_floor_worn_001_diff")
	if d:
		m.detail_enabled = true
		m.detail_uv_layer = BaseMaterial3D.DETAIL_UV_2
		m.detail_blend_mode = BaseMaterial3D.BLEND_MODE_MUL
		m.detail_albedo = d
		m.uv2_scale = Vector3(1.0 / 110.0, 1.0 / 110.0, 1.0)
	m.cull_mode = BaseMaterial3D.CULL_BACK
	return m

# ---------------------------------------------------------------- render meshes

## A render copy of a master mesh: identical positions, flat outward normals, UVs in metres,
## tangents. Winding is normalised from the signed volume, which also repairs the ten v04 nodes
## (eight R1/R2 ramps and the two carved L1/L2 plates) whose triangles face inwards.
## Returns {"mesh": ArrayMesh, "sign": +1/-1 orientation of the source triangles}.
static func render_mesh(src: Mesh, to_model: Transform3D) -> Dictionary:
	var st := SurfaceTool.new()
	st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var sign := 0.0
	for s in src.get_surface_count():
		var arr := src.surface_get_arrays(s)
		var v: PackedVector3Array = arr[Mesh.ARRAY_VERTEX]
		var idx: PackedInt32Array = arr[Mesh.ARRAY_INDEX] if arr[Mesh.ARRAY_INDEX] != null else PackedInt32Array()
		if idx.is_empty():
			idx.resize(v.size())
			for i in v.size():
				idx[i] = i
		var vol := 0.0
		for t in range(0, idx.size() - 2, 3):
			vol += v[idx[t]].dot(v[idx[t + 1]].cross(v[idx[t + 2]]))
		# vol > 0: cross((b-a),(c-a)) points out of the solid
		var out_sign := 1.0 if vol > 0.0 else -1.0
		sign = out_sign
		for t in range(0, idx.size() - 2, 3):
			var a := v[idx[t]]
			var b := v[idx[t + 1]]
			var c := v[idx[t + 2]]
			var n := (b - a).cross(c - a)
			if n.length_squared() < 1e-20:
				continue
			n = n.normalized() * out_sign
			# Godot draws clockwise as front: emit so that cross((b-a),(c-a)) points inward
			var tri := [a, b, c] if (b - a).cross(c - a).dot(n) < 0.0 else [a, c, b]
			for p in tri:
				st.set_normal(n)
				st.set_uv(_box_uv(to_model * p, n))
				st.add_vertex(p)
	st.generate_tangents()
	return {"mesh": st.commit(), "sign": sign}

static func _box_uv(p_model: Vector3, n: Vector3) -> Vector2:
	var p := p_model * SCALE
	var an := n.abs()
	if an.y >= an.x and an.y >= an.z:
		return Vector2(p.x, -p.z)
	if an.x >= an.z:
		return Vector2(p.z * -signf(n.x), -p.y)
	return Vector2(p.x * signf(n.z), -p.y)

## The eight corners of a mesh if it is an axis-aligned box, else an empty AABB.
static func box_of(mesh: Mesh) -> AABB:
	var ab := mesh.get_aabb()
	for s in mesh.get_surface_count():
		for p in mesh.surface_get_arrays(s)[Mesh.ARRAY_VERTEX]:
			for k in 3:
				if absf(p[k] - ab.position[k]) > 1e-4 and absf(p[k] - ab.end[k]) > 1e-4:
					return AABB()
	return ab

# ---------------------------------------------------------------- dressing helpers

static var _unit: BoxMesh

static func _unit_box() -> BoxMesh:
	if _unit == null:
		_unit = BoxMesh.new()
		_unit.size = Vector3.ONE
	return _unit

## One MultiMesh draw for many boxes: items are [centre: Vector3, size: Vector3] in metres.
static func boxes(parent: Node3D, name: String, mat: Material, items: Array, shadows := false) -> MultiMeshInstance3D:
	if items.is_empty():
		return null
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.mesh = _unit_box()
	mm.instance_count = items.size()
	for i in items.size():
		mm.set_instance_transform(i, Transform3D(Basis.from_scale(items[i][1]), items[i][0]))
	var mmi := MultiMeshInstance3D.new()
	mmi.name = name
	mmi.multimesh = mm
	mmi.material_override = mat
	mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if shadows else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	parent.add_child(mmi)
	return mmi

## The twelve edges of a box (metres), as members of thickness t.
static func edge_members(b: AABB, t: float) -> Array:
	var out := []
	var lo := b.position
	var hi := b.end
	var c := b.get_center()
	var s := b.size
	for y in [lo.y, hi.y]:
		for z in [lo.z, hi.z]:
			out.append([Vector3(c.x, y, z), Vector3(s.x + t, t, t)])
		for x in [lo.x, hi.x]:
			out.append([Vector3(x, y, c.z), Vector3(t, t, s.z + t)])
	for x in [lo.x, hi.x]:
		for z in [lo.z, hi.z]:
			out.append([Vector3(x, c.y, z), Vector3(t, s.y, t)])
	return out

## Vertical mullions every `step` m round a box and horizontal transoms every `rise` m.
static func glazing_grid(b: AABB, step: float, rise: float, t: float) -> Array:
	var out := []
	var lo := b.position
	var hi := b.end
	var c := b.get_center()
	var s := b.size
	for x in _ticks(lo.x, hi.x, step):
		for z in [lo.z, hi.z]:
			out.append([Vector3(x, c.y, z), Vector3(t, s.y, t)])
	for z in _ticks(lo.z, hi.z, step):
		for x in [lo.x, hi.x]:
			out.append([Vector3(x, c.y, z), Vector3(t, s.y, t)])
	for y in _ticks(lo.y, hi.y, rise):
		for z in [lo.z, hi.z]:
			out.append([Vector3(c.x, y, z), Vector3(s.x, t * 0.6, t * 0.6)])
		for x in [lo.x, hi.x]:
			out.append([Vector3(x, y, c.z), Vector3(t * 0.6, t * 0.6, s.z)])
	return out

## Interior points strictly between a and b, about `step` apart, evenly spaced.
static func _ticks(a: float, b: float, step: float) -> Array:
	var n := int(floor((b - a) / step))
	var out := []
	if n < 2:
		return out
	var d := (b - a) / n
	for i in range(1, n):
		out.append(a + d * i)
	return out

static func in_hole(x_m: float, z_m: float, pad_m := 0.0) -> bool:
	return absf(x_m) < HOLE_X * SCALE + pad_m and absf(z_m) < HOLE_Z * SCALE + pad_m

# ---------------------------------------------------------------- light, sky, post

## The WorldEnvironment, sun and camera attributes for a quality preset ("high" or "low").
## gl_compatibility (the OpenGL fallback) has no SDFGI, SSIL, SSR or volumetric fog; the low
## preset is used there automatically.
static func environment(quality: String) -> Dictionary:
	var compat := RenderingServer.get_current_rendering_method() == "gl_compatibility"
	var high := quality == "high" and not compat
	var e := Environment.new()
	var sky := Sky.new()
	var ps := PhysicalSkyMaterial.new()
	ps.rayleigh_coefficient = 1.6
	ps.mie_coefficient = 0.006
	ps.mie_eccentricity = 0.82
	ps.turbidity = 7.0
	ps.sun_disk_scale = 1.4
	ps.ground_color = Color(0.22, 0.21, 0.2)
	ps.energy_multiplier = 1.0
	sky.sky_material = ps
	sky.radiance_size = Sky.RADIANCE_SIZE_256 if high else Sky.RADIANCE_SIZE_64
	sky.process_mode = Sky.PROCESS_MODE_QUALITY if high else Sky.PROCESS_MODE_INCREMENTAL
	e.background_mode = Environment.BG_SKY
	e.sky = sky
	e.ambient_light_source = Environment.AMBIENT_SOURCE_SKY
	e.ambient_light_energy = 1.0
	e.reflected_light_source = Environment.REFLECTION_SOURCE_SKY
	e.tonemap_mode = Environment.TONE_MAPPER_AGX
	e.tonemap_exposure = 1.0
	e.tonemap_white = 6.0
	# aerial perspective, not a wall: ~12% at 600 m
	e.fog_enabled = true
	e.fog_mode = Environment.FOG_MODE_EXPONENTIAL
	e.fog_light_color = Color(0.70, 0.74, 0.80)
	e.fog_density = 0.00022
	e.fog_aerial_perspective = 0.55
	e.fog_sky_affect = 0.0
	e.ssao_enabled = true
	e.ssao_radius = 2.5
	e.ssao_intensity = 1.6
	e.ssao_power = 1.4
	e.ssao_detail = 0.6
	e.ssao_light_affect = 0.15
	e.glow_enabled = true
	e.glow_intensity = 0.55
	e.glow_bloom = 0.04
	e.glow_hdr_threshold = 1.2
	e.glow_blend_mode = Environment.GLOW_BLEND_MODE_SOFTLIGHT
	e.adjustment_enabled = true
	e.adjustment_contrast = 1.05
	e.adjustment_saturation = 1.04
	if high:
		e.sdfgi_enabled = true
		e.sdfgi_use_occlusion = true
		e.sdfgi_cascades = 6
		e.sdfgi_min_cell_size = 0.8
		e.sdfgi_energy = 1.0
		e.sdfgi_bounce_feedback = 0.4
		e.sdfgi_read_sky_light = true
		e.ssil_enabled = true
		e.ssil_radius = 8.0
		e.ssil_intensity = 0.9
		e.ssr_enabled = true
		e.ssr_max_steps = 64
		e.ssr_fade_in = 0.15
		e.ssr_fade_out = 2.0
		e.ssr_depth_tolerance = 0.5
		e.volumetric_fog_enabled = true
		e.volumetric_fog_density = 0.00022
		e.volumetric_fog_albedo = Color(0.92, 0.92, 0.95)
		e.volumetric_fog_length = 260.0
		e.volumetric_fog_detail_spread = 2.0
		e.volumetric_fog_ambient_inject = 0.15
		e.volumetric_fog_sky_affect = 0.0
	var we := WorldEnvironment.new()
	we.name = "Site0Environment"
	we.environment = e
	var cam := CameraAttributesPractical.new()
	cam.auto_exposure_enabled = true
	cam.auto_exposure_scale = 0.35
	cam.auto_exposure_speed = 1.2
	cam.auto_exposure_min_sensitivity = 60.0
	cam.auto_exposure_max_sensitivity = 1100.0
	we.camera_attributes = cam
	# late-afternoon sun from the south-east, warm; shadows on PSSM splits tuned per view
	var sun := DirectionalLight3D.new()
	sun.name = "Sun"
	sun.rotation_degrees = Vector3(-31.0, 140.0, 0.0)
	sun.light_color = Color(1.0, 0.87, 0.72)
	sun.light_energy = 2.4
	sun.light_angular_distance = 0.6 if high else 0.0
	sun.shadow_enabled = true
	sun.shadow_bias = 0.04
	sun.shadow_normal_bias = 1.2
	sun.shadow_blur = 1.0
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_PARALLEL_4_SPLITS if high else DirectionalLight3D.SHADOW_PARALLEL_2_SPLITS
	sun.directional_shadow_blend_splits = high
	sun.directional_shadow_fade_start = 0.85
	sun.directional_shadow_max_distance = 900.0
	sun.light_volumetric_fog_energy = 1.0
	# cool fill from the opposite sky, unshadowed: keeps shadow sides readable without fog or glow
	var fill := DirectionalLight3D.new()
	fill.name = "SkyFill"
	fill.rotation_degrees = Vector3(-55.0, -40.0, 0.0)
	fill.light_color = Color(0.72, 0.80, 0.95)
	fill.light_energy = 0.25
	fill.shadow_enabled = false
	fill.sky_mode = DirectionalLight3D.SKY_MODE_LIGHT_ONLY
	fill.light_volumetric_fog_energy = 0.0
	return {"world": we, "sun": sun, "fill": fill, "high": high}

## Viewport-level settings for a preset: antialiasing, upscaling, shadow filtering.
static func apply_viewport(vp: Viewport, high: bool) -> void:
	vp.msaa_3d = Viewport.MSAA_2X if high else Viewport.MSAA_DISABLED
	vp.screen_space_aa = Viewport.SCREEN_SPACE_AA_FXAA
	vp.use_taa = false
	vp.use_debanding = true
	if RenderingServer.get_current_rendering_method() == "gl_compatibility":
		vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_BILINEAR
		vp.scaling_3d_scale = 1.0 if high else 0.8
	else:
		vp.scaling_3d_mode = Viewport.SCALING_3D_MODE_FSR if not high else Viewport.SCALING_3D_MODE_BILINEAR
		vp.scaling_3d_scale = 1.0 if high else 0.77
	vp.mesh_lod_threshold = 1.0 if high else 4.0
	RenderingServer.directional_soft_shadow_filter_set_quality(RenderingServer.SHADOW_QUALITY_SOFT_HIGH if high else RenderingServer.SHADOW_QUALITY_SOFT_LOW)
	RenderingServer.positional_soft_shadow_filter_set_quality(RenderingServer.SHADOW_QUALITY_SOFT_MEDIUM if high else RenderingServer.SHADOW_QUALITY_HARD)
	RenderingServer.directional_shadow_atlas_set_size(4096 if high else 2048, true)
	if RenderingServer.get_current_rendering_method() != "gl_compatibility":
		RenderingServer.environment_set_ssao_quality(RenderingServer.ENV_SSAO_QUALITY_HIGH if high else RenderingServer.ENV_SSAO_QUALITY_LOW, true, 0.5, 2, 50, 300)
		RenderingServer.environment_set_ssil_quality(RenderingServer.ENV_SSIL_QUALITY_MEDIUM, true, 0.5, 2, 50, 300)
		RenderingServer.environment_set_sdfgi_ray_count(RenderingServer.ENV_SDFGI_RAY_COUNT_32 if high else RenderingServer.ENV_SDFGI_RAY_COUNT_8)
		RenderingServer.environment_set_volumetric_fog_volume_size(128, 96)
		RenderingServer.environment_set_volumetric_fog_filter_active(true)

## A ceiling light, unshadowed, faded out with distance so an exterior view pays nothing for it.
static func ceiling_light(pos: Vector3, color: Color, energy: float, rng: float) -> OmniLight3D:
	var l := OmniLight3D.new()
	l.position = pos
	l.light_color = color
	l.light_energy = energy
	l.light_specular = 0.6
	l.omni_range = rng
	l.omni_attenuation = 1.1
	l.shadow_enabled = false
	l.light_volumetric_fog_energy = 0.0
	l.distance_fade_enabled = true
	l.distance_fade_begin = 700.0
	l.distance_fade_length = 150.0
	return l
