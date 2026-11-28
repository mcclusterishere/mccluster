"""Studio sheets for the device masters: front 3/4, rear 3/4 and (workstations) cutaway, per model. Covers the
flagship workstations, the vendor monitors and the building electronics (eu_hq_electronics.py).

  blender -b EU_HQ_Interiors_v2.blend --python render_device_studio.py -- --outdir renders/devices [--samples 96] [--scale 100]

Renders each DEV_<id> master (and its _CUTAWAY) on a neutral sweep with a soft three-light rig. Never saves the file.
"""
import math
import os
import sys

import bpy
from mathutils import Vector

a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
opt = {"outdir": "renders/devices", "samples": "96", "scale": "100", "only": ""}
for i in range(0, len(a), 2):
    opt[a[i][2:]] = a[i + 1]
os.makedirs(opt["outdir"], exist_ok=True)

masters = sorted({c["eu_device_master"] for c in bpy.data.collections if "eu_device_master" in c.keys()})
if opt["only"]:
    masters = [m for m in masters if opt["only"] in m]
scn = bpy.data.scenes.new("DEVICE_STUDIO")
scn.render.engine = "CYCLES"
scn.cycles.samples = int(opt["samples"])
scn.cycles.use_denoising = True
scn.cycles.device = "CPU"
scn.render.resolution_x, scn.render.resolution_y = 1400, 1000
scn.render.resolution_percentage = int(opt["scale"])
scn.view_settings.view_transform = "AgX"
scn.view_settings.look = "AgX - Medium High Contrast"
w = bpy.data.worlds.new("DEVICE_STUDIO_world")
w.use_nodes = True
w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.8, 0.8, 0.82, 1)
w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.08
scn.world = w

# sweep
bpy.ops.mesh.primitive_plane_add(size=8)
sweep = bpy.context.object
for c in sweep.users_collection:
    c.objects.unlink(sweep)
scn.collection.objects.link(sweep)
sm = bpy.data.materials.new("DEVICE_STUDIO_sweep")
sm.use_nodes = True
sm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.30, 0.30, 0.31, 1)
sm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.6
sweep.data.materials.append(sm)


RIG = []


def light(name, loc, energy, size):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy, ld.size = energy, size
    o = bpy.data.objects.new(name, ld)
    o.location = loc
    o.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scn.collection.objects.link(o)
    RIG.append((o, loc, energy))


light("key", (-1.6, -2.0, 2.2), 260, 1.4)
light("fill", (2.2, -1.2, 1.0), 60, 2.0)
light("rim", (0.8, 2.4, 1.8), 220, 1.0)
cam = bpy.data.objects.new("DEVICE_STUDIO_cam", bpy.data.cameras.new("DEVICE_STUDIO_cam"))
scn.collection.objects.link(cam)
scn.camera = cam
inner = bpy.data.objects.new("DEVICE_STUDIO_interior", bpy.data.lights.new("DEVICE_STUDIO_interior", "AREA"))
inner.data.energy, inner.data.size = 0, 0.25
scn.collection.objects.link(inner)
inst = bpy.data.objects.new("DEVICE_STUDIO_instance", None)
inst.instance_type = "COLLECTION"
scn.collection.objects.link(inst)

for mid in masters:
    for variant, views in (("", (("front", (-0.9, -1.25, 0.55)), ("rear", (1.0, 1.25, 0.6)))),
                           ("_CUTAWAY", (("open", (-1.45, -0.35, 0.55)),))):
        c = bpy.data.collections.get("DEV_" + mid + variant)
        if c is None:         # building electronics and monitors are closed housings: no cutaway variant
            continue
        inst.instance_collection = c
        ob = c.objects[0]
        lo = Vector([min(v.co[i] for v in ob.data.vertices) for i in range(3)])
        hi = Vector([max(v.co[i] for v in ob.data.vertices) for i in range(3)])
        mount = ob.get("eu_mount", "desk")
        lift = -lo.z if (lo.z < 0 and mount != "ceiling") else 0.0     # wall devices: sit the housing on the sweep
        inst.location = (0, 0, lift)
        lo.z += lift
        hi.z += lift
        sweep.hide_render = mount == "ceiling"                             # ceiling devices: seen from below
        centre = (lo + hi) / 2
        size = max(hi - lo)
        # cutaway: a soft light just outside the open -X side, aimed in, so the internals read
        inner.data.energy = 45 * (size / 0.5) ** 2 if variant else 0
        inner.location = centre + Vector((-(hi.x - lo.x) * 0.9, -(hi.y - lo.y) * 0.1, (hi.z - lo.z) * 0.25))
        inner.rotation_euler = (centre - inner.location).to_track_quat("-Z", "Y").to_euler()
        k = max(1.0, size / 0.6)                  # scale the rig for large masters (rack, panelboard, 52-in display)
        for o, base, e0 in RIG:
            o.location = Vector(base) * k
            o.rotation_euler = (centre - o.location).to_track_quat("-Z", "Y").to_euler()
            o.data.energy = e0 * k * k
        for vname, d in views:
            if mount in ("ceiling",):            # ceiling devices: seen from below
                d = (d[0], d[1], -abs(d[2]) * 0.8)
            cam.location = centre + Vector(d).normalized() * size * 2.6
            cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
            cam.data.lens = 60
            scn.render.filepath = os.path.join(opt["outdir"], f"{mid}__{vname}.png")
            bpy.ops.render.render(write_still=True, scene=scn.name)
            print("RENDERED", mid, vname, flush=True)
os._exit(0)
