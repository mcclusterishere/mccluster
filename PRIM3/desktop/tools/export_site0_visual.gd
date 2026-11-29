extends SceneTree
## Writes the visual derivative of the Site 0 master: the v04 hierarchy, names, transforms and
## vertex positions unchanged, each mesh carrying flat normals, UVs, tangents and its PBR material
## (textures embedded as JPEG). Dressing, lights and the grade are NOT exported: they belong to the
## viewer, not the asset.
##   godot --headless --path PRIM3/desktop -s res://tools/export_site0_visual.gd -- [out.glb]
## Default output: assets/3d/prim3-site0/visual/PRIM3_Site0_Master_Facility_v04_visual01.glb
## Check it with assets/3d/prim3-site0/tools/check_visual_derivative.py.

const Facility := preload("res://scripts/facility.gd")
const Look := preload("res://scripts/site0_look.gd")

func _initialize() -> void:
	_run()

func _run() -> void:
	var out := ProjectSettings.globalize_path("res://").path_join("../../assets/3d/prim3-site0/visual/PRIM3_Site0_Master_Facility_v04_visual01.glb").simplify_path()
	for a in OS.get_cmdline_user_args():
		if a.ends_with(".glb"):
			out = a
	var f: Node3D = Facility.new()
	root.add_child(f)
	await process_frame
	if f.model == null or not Look.missing.is_empty():
		printerr("master or textures missing; run build.sh --sync first: ", Look.missing)
		quit(1)
		return
	var mats := Look.materials("high")
	var export_mats := {}
	var copy: Node3D = f.model.duplicate()
	copy.scale = Vector3.ONE
	for mi in copy.find_children("*", "MeshInstance3D", true, false):
		var n := String(mi.name)
		var k: String = f.kinds[n]
		if not export_mats.has(k):
			export_mats[k] = _export_material(mats[k], k)
		mi.mesh = _with_material(f._render[n], export_mats[k], mats[k])
		mi.material_override = null
	var doc := GLTFDocument.new()
	doc.image_format = "JPEG"
	doc.lossy_quality = 0.9
	doc.root_node_mode = GLTFDocument.ROOT_NODE_MODE_MULTI_ROOT
	var st := GLTFState.new()
	st.copyright = "Fictional PRIM3 Site 0 facility (McCluster). Surface textures: Poly Haven, CC0."
	var err := doc.append_from_scene(copy, st)
	if err == OK:
		DirAccess.make_dir_recursive_absolute(out.get_base_dir())
		err = doc.write_to_filesystem(st, out)
	print("wrote " + out if err == OK else "export failed: %s" % err)
	copy.free()
	f.queue_free()
	await process_frame
	quit(0 if err == OK else 1)

## glTF has no per-material UV scale without an extension, so the tile size is baked into the UVs
## and the exported material samples at 1:1. Hazard paint is world-triplanar in the viewer; here it
## uses the same metre UVs at its 2.4 m period.
func _export_material(src: StandardMaterial3D, kind: String) -> StandardMaterial3D:
	var m: StandardMaterial3D = src.duplicate()
	m.resource_name = "site0_" + kind
	m.uv1_scale = Vector3.ONE
	m.uv1_triplanar = false
	m.uv1_world_triplanar = false
	return m

func _with_material(src: Mesh, mat: StandardMaterial3D, viewer_mat: StandardMaterial3D) -> ArrayMesh:
	var scale := Vector2(viewer_mat.uv1_scale.x, viewer_mat.uv1_scale.y)
	var out := ArrayMesh.new()
	for s in src.get_surface_count():
		var arr := src.surface_get_arrays(s)
		var uv: PackedVector2Array = arr[Mesh.ARRAY_TEX_UV]
		for i in uv.size():
			uv[i] = uv[i] * scale
		arr[Mesh.ARRAY_TEX_UV] = uv
		out.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arr)
		out.surface_set_material(out.get_surface_count() - 1, mat)
	return out
