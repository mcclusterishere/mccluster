# Editor fix on an existing episode .blend: move a phone close-up's camera to the free-hand side so the raised arm never
# crosses the face (same rule episode_build.py now uses for data/1 episodes). Keeps the shot's framing distance, lens and
# dolly; copies the previous .blend to blend/history/ first.
#   blender -b <episode>.blend --factory-startup --python camera_freehand.py -- <shot> <actor> <set>
import bpy, sys, os, math, shutil, time, json
from mathutils import Vector

shot, actor, setn = sys.argv[sys.argv.index("--") + 1:][:3]
sc = bpy.context.scene
cam = bpy.data.objects["Cam_" + shot]
root = bpy.data.objects["Actor_%s_%s" % (actor, setn)]
marks = sorted([m for m in sc.timeline_markers if m.camera is not None], key=lambda m: m.frame)
i = [m.name for m in marks].index(shot)
s, e = marks[i].frame, (marks[i + 1].frame - 1 if i + 1 < len(marks) else sc.frame_end)
y = root.rotation_euler.z
fwd = Vector((math.cos(y), math.sin(y), 0))
local_y = Vector((-math.sin(y), math.cos(y), 0))
# which shoulder carries the phone: the arm whose driver reads the "phone" control
arm_side = -1
for o in bpy.data.objects:
    if o.name.startswith("Shoulder_%s_%s_" % (actor, setn)) and o.animation_data:
        if any(v.targets[0].data_path == '["phone"]' for fc in o.animation_data.drivers for v in fc.driver.variables):
            arm_side = 1 if o.name.endswith("_1") else -1
away = -local_y * arm_side
head = root.matrix_world.translation + Vector((math.cos(y) * 0.05, math.sin(y) * 0.05, 1.62 * root.scale.z))
dirv = (fwd + away * 0.6).normalized()
tgt = head + Vector((0, 0, -0.03))
hist = os.path.join(os.path.dirname(bpy.data.filepath), "history")
os.makedirs(hist, exist_ok=True)
shutil.copy2(bpy.data.filepath, os.path.join(hist, "%s_%s.blend" % (os.path.splitext(os.path.basename(bpy.data.filepath))[0], time.strftime("%Y%m%d-%H%M%S"))))
ad = cam.animation_data
if ad and ad.action:
    cam.animation_data_clear()
for f, dist in ((s, 1.05), (e, 1.05 * 0.92)):
    loc = head + dirv * dist + Vector((0, 0, -0.02))
    cam.location = loc
    cam.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
    cam.keyframe_insert("location", frame=f)
    cam.keyframe_insert("rotation_euler", frame=f)
# nothing between the lens and the face
dg = bpy.context.evaluated_depsgraph_get()
sc.frame_set((s + e) // 2)
hit = sc.ray_cast(dg, cam.matrix_world.translation, (head - cam.matrix_world.translation).normalized(), distance=(head - cam.matrix_world.translation).length - 0.2)
cam["note"] = (cam.get("note", "") + " | camera on the free-hand side (editor fix)").strip(" |")
bpy.ops.wm.save_mainfile(compress=True)
print("STUDIO_RESULT " + json.dumps({"op": "camera_freehand", "shot": shot, "frames": [s, e], "arm_side": arm_side,
                                      "blocked_by": hit[4].name if hit[0] and hit[4] else None}))
