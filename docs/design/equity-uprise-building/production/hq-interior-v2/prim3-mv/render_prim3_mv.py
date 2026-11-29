"""Review renders for EU_HQ_PRIM3_MV_Sets_v1.blend (Blender 4.2+, Cycles). Never saves the file.

  blender -b EU_HQ_PRIM3_MV_Sets_v1.blend --python render_prim3_mv.py -- --outdir <png dir>
          [--props 1] [--scenes MV01-S02,MV13-S02,...] [--samples 48] [--res 1280x720]

--props renders every PRIM3 prop master on the studio sweep (front 3/4). --scenes renders scene cameras from the
music-video plan. Interiors are lit by the set's own fixtures and the afternoon sun, as the v2 review renders.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
opt = {"outdir": "renders", "props": "0", "scenes": "", "samples": "48", "res": "1280x720", "exposure": "0.4"}
for i in range(0, len(a), 2):
    opt[a[i][2:]] = a[i + 1]
os.makedirs(opt["outdir"], exist_ok=True)
RX, RY = (int(n) for n in opt["res"].lower().split("x"))


def lc_of(c, lc=None):
    lc = lc or bpy.context.view_layer.layer_collection
    if lc.collection == c:
        return lc
    for ch in lc.children:
        r = lc_of(c, ch)
        if r:
            return r


if opt["props"] == "1":
    scn = bpy.data.scenes.new("PRIM3_PROP_STUDIO")
    scn.render.engine = "CYCLES"
    scn.cycles.samples = int(opt["samples"])
    scn.cycles.use_denoising = True
    scn.cycles.device = "CPU"
    scn.render.resolution_x, scn.render.resolution_y = 900, 640
    scn.view_settings.view_transform = "AgX"
    scn.view_settings.look = "AgX - Medium High Contrast"
    w = bpy.data.worlds.new("PRIM3_PROP_STUDIO_world")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.8, 0.8, 0.82, 1)
    w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.10
    scn.world = w
    bpy.ops.mesh.primitive_plane_add(size=12)
    sweep = bpy.context.object
    for c in sweep.users_collection:
        c.objects.unlink(sweep)
    scn.collection.objects.link(sweep)
    sm = bpy.data.materials.new("PRIM3_PROP_STUDIO_sweep")
    sm.use_nodes = True
    sm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.32, 0.32, 0.33, 1)
    sm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.6
    sweep.data.materials.append(sm)
    rig = []
    for name, loc, e, s in (("key", (-1.6, -2.0, 2.2), 260, 1.4), ("fill", (2.2, -1.2, 1.0), 60, 2.0),
                            ("rim", (0.8, 2.4, 1.8), 220, 1.0)):
        ld = bpy.data.lights.new(name, "AREA")
        ld.energy, ld.size = e, s
        o = bpy.data.objects.new(name, ld)
        scn.collection.objects.link(o)
        rig.append((o, loc, e))
    cam = bpy.data.objects.new("PRIM3_PROP_STUDIO_cam", bpy.data.cameras.new("PRIM3_PROP_STUDIO_cam"))
    scn.collection.objects.link(cam)
    scn.camera = cam
    inst = bpy.data.objects.new("PRIM3_PROP_STUDIO_inst", None)
    inst.instance_type = "COLLECTION"
    scn.collection.objects.link(inst)
    for c in sorted((c for c in bpy.data.collections if "eu_prop_master" in c.keys()), key=lambda c: c.name):
        ob = c.objects[0]
        inst.instance_collection = c
        lo = Vector([min(v.co[i] for v in ob.data.vertices) for i in range(3)])
        hi = Vector([max(v.co[i] for v in ob.data.vertices) for i in range(3)])
        lift = -lo.z if lo.z < 0 else 0.0
        inst.location = (0, 0, lift)
        lo.z += lift
        hi.z += lift
        centre = (lo + hi) / 2
        size = max(hi - lo)
        k = max(1.0, size / 0.6)
        for o, base, e0 in rig:
            o.location = Vector(base) * k
            o.rotation_euler = (centre - o.location).to_track_quat("-Z", "Y").to_euler()
            o.data.energy = e0 * k * k
        d = Vector((-0.9, -1.25, 0.62)) if ob.get("eu_mount") != "wall" else Vector((-0.55, -1.4, 0.35))
        cam.location = centre + d.normalized() * size * 2.4
        cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
        cam.data.lens = 60
        cam.data.clip_start = 0.005
        scn.render.filepath = os.path.join(opt["outdir"], f"PROP_{c['eu_prop_master']}.png")
        bpy.ops.render.render(write_still=True, scene=scn.name)
        print("RENDERED", c["eu_prop_master"], flush=True)

if opt["scenes"]:
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples = int(opt["samples"])
    sc.cycles.use_denoising = True
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.04
    sc.cycles.device = "CPU"
    sc.render.resolution_x, sc.render.resolution_y = RX, RY
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.view_settings.exposure = float(opt["exposure"])
    lc_of(bpy.data.collections["_SOURCE_REFERENCE_readonly"]).exclude = True
    bpy.data.collections["EU_Concept_Asset_Proxies"].hide_render = True
    for sid in opt["scenes"].split(","):
        cam = bpy.data.objects["CAM_" + sid]
        sc.camera = cam
        sc.render.filepath = os.path.join(opt["outdir"], f"{sid}.png")
        bpy.ops.render.render(write_still=True)
        print("RENDERED", sid, flush=True)
os._exit(0)
