"""Headless Blender: build (or load) the character, drive shape keys + head pose from visemes and blendshapes,
render PNG frames at the preset size. The runner encodes the MP4 with FFmpeg afterwards.

    blender -b --factory-startup --python blender/render_scene.py -- <job.json>

job.json (written by us/run.py): width, height, fps, frames, engine, engine_fallback, eevee_samples, cycles_samples,
visemes, face, out_dir, track, stamp, character, character_path, face_recon_obj, mix, threads.

The procedural head is the commercial-safe stand-in: it is generated here, so it carries no third-party asset
license. Its controls use ARKit-style names (the same retarget contract as Claude's studio-provisional/face-1 rig),
so a better rig (MPFB2 + ARKit 52, FLAME 2023 Open) can replace it by exposing shape keys with these names.
"""
import json, math, os, sys

import bpy
import bmesh
from mathutils import Vector

CONTROLS = ["jawOpen", "mouthSmile", "mouthPucker", "mouthFrown", "eyeBlinkL", "eyeBlinkR", "browInnerUp", "browDown"]


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    return json.load(open(argv[0], encoding="utf-8"))


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, rgba, rough=0.6):
    m = bpy.data.materials.new(name)
    m.diffuse_color = rgba
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = getattr(m, "node_tree", None)
    if nt:
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf:
            bsdf.inputs["Base Color"].default_value = rgba
            bsdf.inputs["Roughness"].default_value = rough
    return m


def mesh_obj(name, bm, mat, parent=None, loc=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mat)
    ob.location = loc
    if parent:
        ob.parent = parent
    return ob


def sphere(scale, segs=32, rings=16):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2]))
    return bm


def add_key(ob, name, fn):
    if not ob.data.shape_keys:
        ob.shape_key_add(name="Basis")
    k = ob.shape_key_add(name=name, from_mix=False)
    for i, v in enumerate(ob.data.vertices):
        k.data[i].co = fn(v.co.copy())
    return k


def procedural_head(pivot, skin_obj=None):
    """Stylized head: skin (JawOpen key), mouth (open/smile/pucker/frown keys), eyes (blink keys), brows (up/down keys)."""
    skin = material("Skin", (0.55, 0.36, 0.25, 1))
    dark = material("Mouth", (0.12, 0.03, 0.03, 1), 0.8)
    white = material("Eye", (0.95, 0.95, 0.92, 1), 0.2)
    lid = material("Lid", (0.5, 0.32, 0.22, 1))
    hair = material("Brow", (0.05, 0.04, 0.03, 1), 0.9)
    keys = {}
    if skin_obj is None:
        head = mesh_obj("Head", sphere((0.85, 0.95, 1.15), 48, 24), skin, pivot)
        keys["jawOpen"] = [(add_key(head, "jawOpen", lambda c: c + Vector((0, 0, -0.18 * max(0.0, -c.z - 0.35)))) , 1.0)]
    else:
        head = skin_obj
        head.parent = pivot
    mouth = mesh_obj("Mouth", sphere((0.30, 0.05, 0.06)), dark, pivot, (0, -0.86, -0.48))
    keys["jawOpen"] = keys.get("jawOpen", []) + [(add_key(mouth, "open", lambda c: Vector((c.x * 0.85, c.y, c.z * 3.2 - 0.05))), 1.0)]
    keys["mouthSmile"] = [(add_key(mouth, "smile", lambda c: Vector((c.x * 1.35, c.y, c.z + 0.25 * (c.x / 0.3) ** 2 * 0.3))), 1.0)]
    keys["mouthPucker"] = [(add_key(mouth, "pucker", lambda c: Vector((c.x * 0.45, c.y - 0.06, c.z * 1.6))), 1.0)]
    keys["mouthFrown"] = [(add_key(mouth, "frown", lambda c: Vector((c.x, c.y, c.z - 0.25 * (c.x / 0.3) ** 2 * 0.3))), 1.0)]
    for side, x in (("L", 0.32), ("R", -0.32)):
        eye = mesh_obj("Eye" + side, sphere((0.14, 0.06, 0.11)), white, pivot, (x, -0.80, 0.18))
        pupil = mesh_obj("Pupil" + side, sphere((0.05, 0.02, 0.05)), dark, pivot, (x, -0.86, 0.18))
        keys["eyeBlink" + side] = [(add_key(eye, "blink", lambda c: Vector((c.x, c.y, c.z * 0.08))), 1.0),
                                   (add_key(pupil, "blink", lambda c: Vector((c.x, c.y, c.z * 0.05))), 1.0)]
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co = Vector((v.co.x * 0.26, v.co.y * 0.05, v.co.z * 0.04))
        brow = mesh_obj("Brow" + side, bm, hair, pivot, (x, -0.84, 0.40))
        keys.setdefault("browInnerUp", []).append((add_key(brow, "up", lambda c: c + Vector((0, 0, 0.09))), 1.0))
        keys.setdefault("browDown", []).append((add_key(brow, "down", lambda c: c + Vector((0, 0, -0.06))), 1.0))
    return keys


def load_blend_character(path):
    with bpy.data.libraries.load(path, link=False) as (src, dst):
        dst.objects = list(src.objects)
    arm = None
    for ob in dst.objects:
        if ob is None:
            continue
        bpy.context.scene.collection.objects.link(ob)
        if ob.type == "ARMATURE" and arm is None:
            arm = ob
    return arm


def head_bone(arm):
    names = [b.name for b in arm.pose.bones]
    for want in ("head", "Head", "DEF-spine.006", "spine.006", "ORG-spine.006"):
        if want in names:
            return arm.pose.bones[want]
    return next((b for b in arm.pose.bones if "head" in b.name.lower()), None)


def setup_render(job):
    sc = bpy.context.scene
    r = sc.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = job["width"], job["height"], 100
    r.fps = job["fps"]
    sc.frame_start, sc.frame_end = 1, max(1, job["frames"])
    engines = bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items.keys()
    want = {"eevee": ["BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"], "workbench": ["BLENDER_WORKBENCH"], "cycles": ["CYCLES"]}
    chosen = None
    for e in [job["engine"], job.get("engine_fallback") or "workbench"]:
        if job.get("force_engine") and e != job["force_engine"]:
            continue
        for cand in want.get(e, []):
            if cand in engines:
                chosen = cand
                break
        if chosen:
            break
    r.engine = chosen or "BLENDER_WORKBENCH"
    if "EEVEE" in r.engine:
        try:
            sc.eevee.taa_render_samples = int(job["eevee_samples"])
        except Exception:
            pass
    elif r.engine == "CYCLES":
        sc.cycles.samples = int(job["cycles_samples"])
        sc.cycles.device = "CPU"
        try:
            sc.cycles.use_denoising = False
        except Exception:
            pass
    else:
        sc.display.shading.light = "STUDIO"
        sc.display.shading.color_type = "MATERIAL"
    if job.get("threads"):
        r.threads_mode = "FIXED"
        r.threads = int(job["threads"])
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.filepath = os.path.join(job["out_dir"], "frames", "f_")
    r.use_file_extension = True
    try:
        r.use_stamp = True
        for a in ("use_stamp_date", "use_stamp_time", "use_stamp_render_time", "use_stamp_frame", "use_stamp_camera",
                  "use_stamp_lens", "use_stamp_scene", "use_stamp_filename", "use_stamp_memory", "use_stamp_hostname",
                  "use_stamp_marker", "use_stamp_sequencer_strip", "use_stamp_frame_range", "use_stamp_time"):
            if hasattr(r, a):
                setattr(r, a, False)
        r.use_stamp_note = True
        r.stamp_note_text = "%s | %s | %dx%d" % (job["stamp"], job["preset"], job["width"], job["height"])
        r.stamp_font_size = max(10, job["height"] // 30)
    except Exception:
        pass
    return r.engine


def world_and_lights(target):
    sc = bpy.context.scene
    w = bpy.data.worlds.new("World")
    sc.world = w
    w.color = (0.08, 0.09, 0.11)
    try:
        w.use_nodes = True
        bg = w.node_tree.nodes.get("Background")
        if bg:
            bg.inputs[0].default_value = (0.08, 0.09, 0.11, 1)
            bg.inputs[1].default_value = 0.6
    except Exception:
        pass
    for name, loc, energy in (("Key", (2.5, -3.5, 3.0), 600), ("Fill", (-3, -2.5, 1.0), 200), ("Rim", (0, 3, 3), 300)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy = energy
        ld.size = 2.0
        lo = bpy.data.objects.new(name, ld)
        sc.collection.objects.link(lo)
        lo.location = Vector(loc) + target
        lo.rotation_euler = (target - lo.location).to_track_quat("-Z", "Y").to_euler()


def camera(target, dist, lens=50):
    sc = bpy.context.scene
    cd = bpy.data.cameras.new("Cam")
    cd.lens = lens
    cam = bpy.data.objects.new("Cam", cd)
    sc.collection.objects.link(cam)
    cam.location = target + Vector((0, -dist, 0.1 * dist))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.camera = cam
    return cam


def controls_for(job, f, vis, face):
    mix = job.get("mix", {})
    v = vis[f] if f < len(vis) else {"open": 0, "wide": 0, "round": 0}
    fr = face[f] if f < len(face) else {"bs": {}, "head": {"yaw": 0, "pitch": 0, "roll": 0}}
    bs = fr.get("bs", {})
    avg = lambda a, b: 0.5 * (bs.get(a, 0.0) + bs.get(b, 0.0))
    w = float(mix.get("blendshape_mouth_weight", 0.8))
    bs_open = bs.get("jawOpen", 0.0) * w
    mode = mix.get("mouth", "max")
    jaw = {"visemes": v["open"], "blendshapes": bs_open}.get(mode, max(v["open"], bs_open))
    smile = max(avg("mouthSmileLeft", "mouthSmileRight"), v.get("wide", 0) * (mode != "blendshapes"))
    pucker = max(bs.get("mouthPucker", 0.0), bs.get("mouthFunnel", 0.0), v.get("round", 0) * (mode != "blendshapes"))
    c = {"jawOpen": jaw, "mouthSmile": smile, "mouthPucker": pucker, "mouthFrown": avg("mouthFrownLeft", "mouthFrownRight"),
         "eyeBlinkL": bs.get("eyeBlinkLeft", 0.0), "eyeBlinkR": bs.get("eyeBlinkRight", 0.0),
         "browInnerUp": bs.get("browInnerUp", 0.0), "browDown": avg("browDownLeft", "browDownRight")}
    return {k: max(0.0, min(1.0, float(x))) for k, x in c.items()}, fr.get("head", {})


def main():
    job = args()
    clear()
    vis = json.load(open(job["visemes"], encoding="utf-8"))["frames"]
    face = json.load(open(job["face"], encoding="utf-8"))["frames"]
    n = job["frames"]
    gain = float(job.get("mix", {}).get("head_pose_gain", 1.0))
    pivot = bpy.data.objects.new("HeadPivot", None)
    bpy.context.scene.collection.objects.link(pivot)
    pivot.rotation_mode = "XYZ"
    keys, bone, arm = {}, None, None
    if job.get("character") == "procedural-head":
        skin_obj = None
        if job.get("face_recon_obj"):
            bpy.ops.wm.obj_import(filepath=job["face_recon_obj"])
            skin_obj = bpy.context.selected_objects[0]
            dims = max(skin_obj.dimensions) or 1.0
            skin_obj.scale = [2.2 / dims] * 3
        keys = procedural_head(pivot, skin_obj)
        target, dist = Vector((0, 0, 0)), 6.5
    else:
        arm = load_blend_character(job["character_path"])
        if arm is None:
            raise SystemExit("no armature in %s" % job["character_path"])
        bone = head_bone(arm)
        if bone is None:
            raise SystemExit("no head bone in %s" % arm.name)
        bone.rotation_mode = "XYZ"
        target = arm.matrix_world @ bone.head
        dist = 1.6
    engine = setup_render(job)
    world_and_lights(target)
    camera(target, dist)
    for f in range(n):
        frame = f + 1
        ctrl, head = controls_for(job, f, vis, face)
        for name, lst in keys.items():
            for kb, scale in lst:
                kb.value = ctrl.get(name, 0.0) * scale
                kb.keyframe_insert("value", frame=frame)
        rot = (gain * head.get("pitch", 0.0), gain * head.get("roll", 0.0), gain * head.get("yaw", 0.0))
        if bone is not None:
            bone.rotation_euler = (rot[0], rot[2], rot[1])
            bone.keyframe_insert("rotation_euler", frame=frame)
        else:
            pivot.rotation_euler = rot
            pivot.keyframe_insert("rotation_euler", frame=frame)
    if job.get("save_blend"):
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(job["out_dir"], "scene.blend"))
    bpy.ops.render.render(animation=True)
    print("US_RENDER_DONE engine=%s frames=%d" % (engine, n))
    with open(os.path.join(job["out_dir"], "blender_result.json"), "w", encoding="utf-8") as fh:
        json.dump({"engine": engine, "frames": n, "blender": bpy.app.version_string}, fh)


main()
