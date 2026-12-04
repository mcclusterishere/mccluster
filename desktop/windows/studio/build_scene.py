# EquityNet Studio scene builder for Blender 5.1+ (headless).
#   blender -b --factory-startup --python build_scene.py -- build  <project dir>
#   blender -b --factory-startup --python build_scene.py -- render <project dir>
# build:  reads project.json, builds set, two actors, one camera per shot (cut by timeline markers), captions
#         and the dialogue audio, saves master.blend, exports scene.glb and renders one still per shot.
# render: opens master.blend (the owner may have edited it) and renders drama.mp4 with the dialogue.
# Everything is generated from primitives in this file: no downloads, no add-ons beyond Blender's own.
import bpy, sys, os, json, math, random, traceback
from mathutils import Vector

def say(*parts):
    print(*parts, flush=True)

def progress(done, total, text):
    say("STUDIO_PROGRESS", done, total, text)

ARGS = sys.argv[sys.argv.index("--") + 1:]
MODE, ROOT = ARGS[0], ARGS[1]
with open(os.path.join(ROOT, "project.json"), encoding="utf-8") as fh:
    P = json.load(fh)

FPS = int(P.get("fps") or 24)
VERTICAL = P.get("aspect", "vertical") == "vertical"
QUALITY = P.get("quality", "preview")
SIZES = {("preview", True): (432, 768), ("final", True): (720, 1280), ("preview", False): (768, 432), ("final", False): (1280, 720)}
SAMPLES = {"preview": 6, "final": 24}
F = lambda frame: int(frame) + 1  # project frames start at 0, Blender's at 1

def lin(hexcol):
    h = hexcol.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)

def material(name, hexcol, rough=0.55, emit=0.0, metal=0.0, alpha=1.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    rgb = lin(hexcol)
    m.diffuse_color = rgb + (1.0,)
    tree = getattr(m, "node_tree", None)
    bsdf = None
    if tree:
        for n in tree.nodes:
            if n.type == "BSDF_PRINCIPLED":
                bsdf = n
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgb + (1.0,)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if emit > 0:
            bsdf.inputs["Emission Color"].default_value = rgb + (1.0,)
            bsdf.inputs["Emission Strength"].default_value = emit
        if alpha < 1.0:
            bsdf.inputs["Alpha"].default_value = alpha
    return m

def prim(kind, loc, scale=(1, 1, 1), rot=(0, 0, 0), mat=None, name=None, parent=None, seg=32, bevel=0.0, smooth=None):
    if kind == "cube":
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    elif kind == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=seg, ring_count=max(8, seg // 2), location=loc, rotation=rot)
    elif kind == "cyl":
        bpy.ops.mesh.primitive_cylinder_add(radius=1, depth=1, vertices=seg, location=loc, rotation=rot)
    elif kind == "cone":
        bpy.ops.mesh.primitive_cone_add(radius1=1, radius2=0.35, depth=1, vertices=seg, location=loc, rotation=rot)
    else:
        bpy.ops.mesh.primitive_plane_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = scale
    if name:
        o.name = name
    if mat:
        o.data.materials.append(mat)
    if smooth if smooth is not None else kind in ("sphere", "cyl", "cone"):
        bpy.ops.object.shade_smooth()
    if bevel > 0:
        mod = o.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
    if parent:
        o.parent = parent
    return o

def empty(name, loc, parent=None, rot=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.location = loc
    e.rotation_euler = rot
    e.empty_display_size = 0.1
    if parent:
        e.parent = parent
    return e

def key(obj, path, frame):
    obj.keyframe_insert(data_path=path, frame=frame)

# ---------------------------------------------------------------- look

SKIN = {"deep": "#4a2c1d", "brown": "#7a4b30", "tan": "#b98260", "light": "#e5b99a"}
HAIR = {"black": "#141110", "brown": "#4b2f1e", "blonde": "#c9a35d", "red": "#8a3b1f", "gray": "#8f8d8a"}
MOODS = {
    "drama":    {"wall": "#3b3f4a", "floor": "#4a3a2e", "key": "#ffd3a8", "fill": "#9fb7ff", "fill_e": 0.35},
    "comedy":   {"wall": "#e7c27a", "floor": "#9a6b45", "key": "#fff1d6", "fill": "#ffe2b8", "fill_e": 0.7},
    "thriller": {"wall": "#22262c", "floor": "#2b2b2e", "key": "#c9dcff", "fill": "#3b5a8a", "fill_e": 0.15},
    "romance":  {"wall": "#7a4a55", "floor": "#5a3b2e", "key": "#ffc59a", "fill": "#ff9fb2", "fill_e": 0.45},
    "mystery":  {"wall": "#2f3a3a", "floor": "#3a332b", "key": "#ffe0b0", "fill": "#5fa0a0", "fill_e": 0.25},
}

def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0  # no master.blend1 beside the master

# ---------------------------------------------------------------- set

def props_for(place, table_top, mood):
    wood = material("Wood", "#6d4a32", 0.5)
    dark = material("Dark", "#1e1f22", 0.6)
    fabric = material("Fabric", "#4f5d6e", 0.9)
    metal = material("Metal", "#9aa0a6", 0.35, metal=0.8)
    green = material("Leaves", "#3f7a3a", 0.8)
    glow = material("LampGlow", "#ffd8a0", 0.4, emit=6.0)
    interior = place.get("setting") == "interior"
    slots = [(-2.3, 1.7), (2.3, 1.7), (-3.0, 0.5), (3.0, 0.5), (0.0, 2.1), (-1.2, 2.2)] if interior else \
            [(-2.6, 2.2), (2.6, 2.2), (-3.4, 0.8), (3.4, 0.8), (0.0, 3.2), (1.4, 3.0)]
    i = 0
    for p in place.get("props", []):
        if p in ("cup", "phone"):
            continue
        if p == "table":
            top = prim("cube", (0, 0.55, 0.74), (1.0, 0.62, 0.05), mat=wood, name="Table", bevel=0.01)
            for sx in (-1, 1):
                for sy in (-1, 1):
                    prim("cube", (sx * 0.44, 0.55 + sy * 0.25, 0.36), (0.05, 0.05, 0.72), mat=wood)
            table_top.append(top)
            continue
        if i >= len(slots):
            break
        x, y = slots[i]
        i += 1
        if p == "chair":
            prim("cube", (x, y, 0.45), (0.45, 0.45, 0.06), mat=wood, bevel=0.01)
            prim("cube", (x, y + 0.21, 0.75), (0.45, 0.05, 0.55), mat=wood, bevel=0.01)
            for sx in (-1, 1):
                for sy in (-1, 1):
                    prim("cube", (x + sx * 0.19, y + sy * 0.19, 0.22), (0.04, 0.04, 0.45), mat=wood)
        elif p == "sofa":
            prim("cube", (x, y, 0.25), (1.8, 0.8, 0.4), mat=fabric, bevel=0.05)
            prim("cube", (x, y + 0.32, 0.65), (1.8, 0.18, 0.6), mat=fabric, bevel=0.05)
            for sx in (-1, 1):
                prim("cube", (x + sx * 0.85, y, 0.5), (0.18, 0.8, 0.35), mat=fabric, bevel=0.05)
        elif p == "lamp":
            prim("cyl", (x, y, 0.75), (0.025, 0.025, 1.5), mat=metal)
            prim("cone", (x, y, 1.55), (0.22, 0.22, 0.3), mat=glow)
            bpy.ops.object.light_add(type="POINT", location=(x, y - 0.2, 1.45))
            l = bpy.context.active_object
            l.data.energy = 60
            l.data.color = lin("#ffd0a0")
        elif p == "door":
            prim("cube", (x, 2.55 if interior else y, 1.0), (0.95, 0.06, 2.0), mat=material("Door", "#5a3a28", 0.5), bevel=0.01)
            prim("sphere", (x + 0.35, 2.5 if interior else y - 0.05, 1.0), (0.035, 0.035, 0.035), mat=metal)
        elif p == "window":
            sky = "#cfe6ff" if place.get("time_of_day") == "day" else "#24345c"
            prim("plane", (x, 2.57, 1.65), (1.2, 1.0, 1), rot=(math.pi / 2, 0, 0), mat=material("WindowExtra", sky, emit=2.5))
        elif p == "bed":
            prim("cube", (x, y, 0.28), (1.5, 2.0, 0.45), mat=material("Sheets", "#d8d2c8", 0.9), bevel=0.05)
            prim("cube", (x, y + 0.85, 0.6), (1.5, 0.08, 0.9), mat=wood, bevel=0.02)
        elif p == "counter":
            prim("cube", (x, y, 0.46), (2.0, 0.6, 0.92), mat=material("Counter", "#d9d4cc", 0.3), bevel=0.01)
        elif p == "plant":
            prim("cyl", (x, y, 0.2), (0.18, 0.18, 0.4), mat=material("Pot", "#a0522d", 0.7))
            prim("sphere", (x, y, 0.75), (0.38, 0.38, 0.5), mat=green, seg=16)
        elif p == "bookshelf":
            prim("cube", (x, y, 1.0), (1.0, 0.35, 2.0), mat=wood, bevel=0.01)
            for k in range(4):
                prim("cube", (x, y - 0.12, 0.35 + k * 0.45), (0.9, 0.12, 0.3), mat=material("Books%d" % k, ["#8a2f2f", "#2f5a8a", "#c49a3a", "#3a7a5a"][k], 0.8))
        elif p == "car":
            body = material("CarPaint", "#7a1f24", 0.25, metal=0.6)
            prim("cube", (x, y, 0.55), (3.6, 1.6, 0.6), mat=body, bevel=0.12)
            prim("cube", (x - 0.2, y, 1.05), (2.0, 1.45, 0.5), mat=material("CarGlass", "#1a2430", 0.1, metal=0.3), bevel=0.12)
            for sx in (-1, 1):
                for sy in (-1, 1):
                    prim("cyl", (x + sx * 1.15, y + sy * 0.8, 0.34), (0.34, 0.34, 0.22), rot=(math.pi / 2, 0, 0), mat=dark)
        elif p == "bench":
            prim("cube", (x, y, 0.45), (1.6, 0.45, 0.06), mat=wood, bevel=0.01)
            prim("cube", (x, y + 0.2, 0.75), (1.6, 0.05, 0.4), mat=wood, bevel=0.01)
            for sx in (-1, 1):
                prim("cube", (x + sx * 0.7, y, 0.22), (0.06, 0.45, 0.45), mat=metal)
        elif p == "streetlight":
            prim("cyl", (x, y, 2.0), (0.06, 0.06, 4.0), mat=metal)
            prim("cube", (x, y - 0.35, 4.0), (0.25, 0.8, 0.12), mat=metal)
            prim("plane", (x, y - 0.55, 3.93), (0.2, 0.4, 1), rot=(math.pi, 0, 0), mat=material("StreetGlow", "#ffcf8a", emit=12.0))
            bpy.ops.object.light_add(type="SPOT", location=(x, y - 0.55, 3.9))
            l = bpy.context.active_object
            l.data.energy = 900
            l.data.spot_size = math.radians(80)
            l.data.color = lin("#ffcf8a")
        elif p == "tree":
            prim("cyl", (x, y, 1.0), (0.15, 0.15, 2.0), mat=material("Bark", "#4a3224", 0.9))
            prim("sphere", (x, y, 2.6), (1.1, 1.1, 1.3), mat=green, seg=16)
        else:  # box
            prim("cube", (x, y, 0.3), (0.6, 0.6, 0.6), mat=material("Cardboard", "#b08a5a", 0.9), bevel=0.01)
    # small props sit on the table when there is one, else on the floor in front of the back wall
    for p in place.get("props", []):
        if p not in ("cup", "phone"):
            continue
        z = 0.77 if table_top else 0.02
        if p == "cup":
            prim("cyl", (0.25, 0.5, z + 0.06), (0.045, 0.045, 0.12), mat=material("Cup", "#e8e4dc", 0.3))
        else:
            prim("cube", (-0.22, 0.55, z + 0.005), (0.08, 0.16, 0.01), mat=dark, bevel=0.004)

def build_set(place, mood):
    interior = place.get("setting") == "interior"
    night = place.get("time_of_day") != "day"
    if interior:
        prim("plane", (0, 0, 0), (14, 14, 1), mat=material("Floor", mood["floor"], 0.45), name="Floor")
        wall = material("Wall", mood["wall"], 0.85)
        prim("cube", (0, 2.7, 1.8), (10, 0.2, 3.6), mat=wall, name="BackWall")
        for sx in (-1, 1):
            prim("cube", (sx * 4.2, 0, 1.8), (0.2, 6, 3.6), mat=wall)
        prim("cube", (0, 2.58, 0.06), (10, 0.04, 0.12), mat=material("Trim", "#d8d0c4", 0.5))
        sky = "#24345c" if night else "#cfe6ff"
        prim("plane", (1.6, 2.59, 1.75), (1.5, 1.2, 1), rot=(math.pi / 2, 0, 0), mat=material("WindowGlow", sky, emit=1.2 if night else 3.0), name="Window")
        frame = material("Frame", "#d8d0c4", 0.5)
        prim("cube", (1.6, 2.57, 1.75), (0.05, 0.03, 1.2), mat=frame)
        prim("cube", (1.6, 2.57, 1.75), (1.5, 0.03, 0.05), mat=frame)
    else:
        prim("plane", (0, 0, 0), (40, 40, 1), mat=material("Ground", "#34373c", 0.8), name="Ground")
        prim("cube", (0, 1.8, 0.07), (40, 2.4, 0.14), mat=material("Sidewalk", "#6b6b6b", 0.85))
        rnd = random.Random(7)
        for k in range(7):
            w, h = rnd.uniform(3, 6), rnd.uniform(6, 16)
            x = -16 + k * 5.4
            prim("cube", (x, 9 + rnd.uniform(0, 3), h / 2), (w, 4, h), mat=material("Building%d" % k, ["#2b2f3a", "#3a3030", "#2f3a33", "#383838"][k % 4], 0.8))
            if night:
                lit = material("LitWindow", "#ffcf7a", emit=4.0)
                for wy in range(int(h // 2.2)):
                    if rnd.random() < 0.55:
                        prim("plane", (x + rnd.uniform(-w / 3, w / 3), 6.9 + rnd.uniform(0, 3) - 2, 1.5 + wy * 2.2), (0.7, 0.9, 1), rot=(math.pi / 2, 0, 0), mat=lit)

def build_world(place, mood):
    night = place.get("time_of_day") != "day"
    interior = place.get("setting") == "interior"
    w = bpy.data.worlds.new("StudioWorld")
    bpy.context.scene.world = w
    try:
        w.use_nodes = True
    except Exception:
        pass
    sky = "#0b1020" if night else ("#8fb4e0" if not interior else "#6d7480")
    strength = 0.25 if night else 0.8
    tree = getattr(w, "node_tree", None)
    if tree:
        for n in tree.nodes:
            if n.type == "BACKGROUND":
                n.inputs["Color"].default_value = lin(sky) + (1.0,)
                n.inputs["Strength"].default_value = strength
    else:
        w.color = lin(sky)

def area_light(name, loc, target, energy, color, size):
    bpy.ops.object.light_add(type="AREA", location=loc)
    l = bpy.context.active_object
    l.name = name
    l.data.energy = energy
    l.data.color = lin(color)
    l.data.size = size
    d = Vector(target) - Vector(loc)
    l.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()
    return l

def build_lights(place, mood):
    night = place.get("time_of_day") != "day"
    k = 0.65 if night else 1.0
    area_light("Key", (-2.6, -3.0, 3.4), (0, 0, 1.3), 520 * k, mood["key"], 2.0)
    area_light("Fill", (3.0, -2.6, 2.0), (0, 0, 1.3), 520 * mood["fill_e"] * k, mood["fill"], 3.0)
    area_light("Rim", (0.0, 2.2, 3.2), (0, 0, 1.5), 380 * k, "#ffffff" if not night else "#9fb7ff", 2.5)
    if place.get("setting") != "interior" and not night:
        bpy.ops.object.light_add(type="SUN", location=(0, 0, 10))
        s = bpy.context.active_object
        s.data.energy = 3.0
        s.rotation_euler = (math.radians(50), 0, math.radians(30))

# ---------------------------------------------------------------- actors

def build_actor(c, x, face):
    name = c.get("name") or c["id"]
    root = empty("Actor_" + c["id"], (x, 0, 0), rot=(0, 0, 0 if face > 0 else math.pi))
    root["studio_name"] = name
    skin = material("Skin_" + c["id"], SKIN.get(c.get("skin_tone"), "#b98260"), 0.5)
    cloth = material("Cloth_" + c["id"], c.get("color") or "#8899aa", 0.75)
    pants = material("Pants_" + c["id"], "#24262b", 0.8)
    hair = material("Hair_" + c["id"], HAIR.get(c.get("hair"), "#141110"), 0.6)
    black = material("Eye", "#0a0a0a", 0.2)
    mouthm = material("Mouth", "#5a1f1f", 0.6)
    shoe = material("Shoe", "#121212", 0.5)
    for s in (-1, 1):
        prim("cyl", (0, s * 0.1, 0.42), (0.075, 0.075, 0.84), mat=pants, parent=root)
        prim("cube", (0.05, s * 0.1, 0.04), (0.26, 0.11, 0.08), mat=shoe, parent=root, bevel=0.02)
    spine = empty("Spine_" + c["id"], (0, 0, 0.86), parent=root)
    prim("sphere", (0, 0, 0), (0.17, 0.2, 0.12), mat=pants, parent=spine)
    torso = prim("sphere", (0, 0, 0.3), (0.19, 0.245, 0.34), mat=cloth, name="Torso_" + c["id"], parent=spine)
    shoulders = []
    for s in (-1, 1):
        sh = empty("Shoulder_%s_%d" % (c["id"], s), (0, s * 0.27, 0.52), parent=spine)
        prim("cyl", (0, 0, -0.27), (0.058, 0.058, 0.54), mat=cloth, parent=sh)
        prim("sphere", (0, 0, -0.58), (0.062, 0.062, 0.07), mat=skin, parent=sh, seg=16)
        shoulders.append(sh)
    neck = empty("Neck_" + c["id"], (0, 0, 0.61), parent=spine)
    prim("cyl", (0, 0, 0.04), (0.058, 0.058, 0.12), mat=skin, parent=neck)
    head = prim("sphere", (0, 0, 0.2), (0.15, 0.14, 0.17), mat=skin, name="Head_" + c["id"], parent=neck)
    prim("sphere", (-0.02, 0, 0.265), (0.158, 0.152, 0.12), mat=hair, parent=neck)
    prim("sphere", (-0.075, 0, 0.2), (0.1, 0.145, 0.13), mat=hair, parent=neck)
    white = material("EyeWhite", "#f2efe8", 0.3)
    eyes, brows = [], []
    for s in (-1, 1):
        prim("sphere", (0.128, s * 0.05, 0.215), (0.012, 0.026, 0.024), mat=white, parent=neck, seg=12)
        eyes.append(prim("sphere", (0.137, s * 0.05, 0.215), (0.012, 0.016, 0.02), mat=black, parent=neck, seg=12))
        brow = prim("cube", (0.14, s * 0.052, 0.255), (0.012, 0.045, 0.009), mat=hair, parent=neck, bevel=0.003)
        brow["side"] = s
        brows.append(brow)
    prim("sphere", (0.152, 0, 0.175), (0.022, 0.018, 0.03), mat=skin, parent=neck, seg=12)
    mouth = prim("sphere", (0.141, 0, 0.13), (0.006, 0.04, 0.006), mat=mouthm, parent=neck, seg=12)
    focus = empty("Focus_" + c["id"], (0.1, 0, 0.2), parent=neck)
    return {"root": root, "spine": spine, "torso": torso, "neck": neck, "head": head, "eyes": eyes, "brows": brows, "mouth": mouth, "shoulders": shoulders, "face": face, "x": x, "focus": focus}

LEAN = {"angry": 7, "scared": -6, "happy": 2, "surprised": -4}
HEAD_PITCH = {"sad": 12, "surprised": -9, "tender": 4, "scared": -4}
HEAD_ROLL = {"tender": 9, "sad": 4, "happy": -5}
# brow roll in degrees (positive raises the inner end) and lift in metres
BROWS = {"angry": (-22, -0.006), "sad": (18, 0.002), "scared": (14, 0.01), "surprised": (0, 0.016), "tender": (8, 0.004), "happy": (0, 0.006)}

def brow_pose(a, emotion, frame):
    roll, lift = BROWS.get(emotion, (0, 0))
    for b in a["brows"]:
        b.rotation_euler = (math.radians(roll) * b["side"], 0, 0)
        b.location = (0.14, b["side"] * 0.052, 0.255 + lift)
        key(b, "rotation_euler", frame)
        key(b, "location", frame)
GESTURE = {"angry": -55, "happy": -40, "surprised": -65, "scared": -30}

def animate(actors, lines, total):
    rnd = random.Random(11)
    end = F(total) + 2
    for a in actors.values():
        cheat = -a["face"] * math.radians(12)
        a["neck"].rotation_euler = (0, 0, cheat)
        key(a["neck"], "rotation_euler", 1)
        a["spine"].rotation_euler = (0, 0, 0)
        key(a["spine"], "rotation_euler", 1)
        for sh in a["shoulders"]:
            sh.rotation_euler = (0, 0, 0)
            key(sh, "rotation_euler", 1)
        for f in range(1, end, int(FPS * 1.6)):
            a["torso"].scale = (0.19, 0.245, 0.34 * (1.0 if (f // int(FPS * 1.6)) % 2 == 0 else 1.025))
            key(a["torso"], "scale", f)
        f = rnd.randint(10, 40)
        while f < end:
            for e in a["eyes"]:
                for df, sz in ((0, 0.022), (2, 0.003), (4, 0.022)):
                    e.scale = (0.018, 0.018, sz)
                    key(e, "scale", f + df)
            f += rnd.randint(int(FPS * 2.4), int(FPS * 4.2))
        a["mouth"].scale = (0.006, 0.04, 0.004)
        key(a["mouth"], "scale", 1)
        brow_pose(a, "neutral", 1)
    for line in lines:
        a = actors.get(line["speaker"])
        if not a or "start_frame" not in line:
            continue
        s, e = F(line["start_frame"]), F(line["end_frame"])
        emotion = line.get("emotion", "neutral")
        cheat = -a["face"] * math.radians(12)
        # lip flap
        f = s
        while f < e:
            a["mouth"].scale = (0.006, 0.04, rnd.uniform(0.012, 0.026))
            key(a["mouth"], "scale", f)
            a["mouth"].scale = (0.006, 0.04, 0.004)
            key(a["mouth"], "scale", f + 2)
            f += rnd.choice((3, 4, 4, 5))
        a["mouth"].scale = (0.006, 0.04, 0.004)
        key(a["mouth"], "scale", e + 1)
        brow_pose(a, "neutral", max(1, s - 3))
        brow_pose(a, emotion, s + 4)
        brow_pose(a, emotion, max(s + 5, e))
        brow_pose(a, "neutral", e + 10)
        # head: emotion pose plus small nods while talking
        pitch, roll = math.radians(HEAD_PITCH.get(emotion, 0)), math.radians(HEAD_ROLL.get(emotion, 0))
        a["neck"].rotation_euler = (0, 0, cheat)
        key(a["neck"], "rotation_euler", max(1, s - 4))
        f = s
        while f < e:
            a["neck"].rotation_euler = (roll, pitch + math.radians(rnd.uniform(-4, 4)), cheat + math.radians(rnd.uniform(-3, 3)))
            key(a["neck"], "rotation_euler", f)
            f += rnd.randint(9, 15)
        a["neck"].rotation_euler = (0, 0, cheat)
        key(a["neck"], "rotation_euler", e + 6)
        # body lean
        lean = math.radians(LEAN.get(emotion, 0))
        a["spine"].rotation_euler = (0, 0, 0)
        key(a["spine"], "rotation_euler", max(1, s - 6))
        a["spine"].rotation_euler = (0, lean, 0)
        key(a["spine"], "rotation_euler", s + 6)
        key(a["spine"], "rotation_euler", max(s + 7, e - 4))
        a["spine"].rotation_euler = (0, 0, 0)
        key(a["spine"], "rotation_euler", e + 8)
        # one arm gesture for big emotions
        g = GESTURE.get(emotion)
        if g:
            sh = a["shoulders"][1]
            sh.rotation_euler = (0, 0, 0)
            key(sh, "rotation_euler", s)
            sh.rotation_euler = (math.radians(-10), math.radians(g), 0)
            key(sh, "rotation_euler", s + 8)
            key(sh, "rotation_euler", max(s + 9, e - 6))
            sh.rotation_euler = (0, 0, 0)
            key(sh, "rotation_euler", e + 4)
        if emotion == "happy":
            for f in range(s, e, 8):
                a["root"].location = (a["x"], 0, 0.025 if (f // 8) % 2 == 0 else 0)
                key(a["root"], "location", f)
            a["root"].location = (a["x"], 0, 0)
            key(a["root"], "location", e + 2)

# ---------------------------------------------------------------- cameras, captions, audio

def view_size(lens, distance):
    # visible width/height in metres at `distance` for a 36 mm sensor fitted to the image's larger side
    big = 36.0 / lens * distance
    return (big * 9 / 16, big) if VERTICAL else (big, big * 9 / 16)

def look(obj, loc, target):
    obj.location = loc
    obj.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

def build_cameras(shots, actors):
    cams = {}
    wide_d = 3.7 if VERTICAL else 4.1
    for shot in shots:
        kind, subj = shot["kind"], shot.get("subject")
        cam_data = bpy.data.cameras.new("Cam_" + shot["id"])
        cam = bpy.data.objects.new("Cam_" + shot["id"], cam_data)
        bpy.context.scene.collection.objects.link(cam)
        cam_data.lens = float(shot.get("lens") or 35) + (4 if VERTICAL and kind in ("wide", "outro") else 0)
        cam_data.clip_start = 0.05
        s, e = F(shot["start_frame"]), F(shot["end_frame"])
        a = actors.get(subj) if subj else None
        if kind in ("wide", "outro") or not a:
            start, target = (0, -wide_d, 1.5), (0, 0.2, 1.22)
            look(cam, start, target)
            key(cam, "location", s); key(cam, "rotation_euler", s)
            if kind == "outro":
                look(cam, (0, -wide_d - 1.4, 2.0), target)
            else:
                look(cam, (0.25, -wide_d + 0.35, 1.45), target)
            key(cam, "location", e); key(cam, "rotation_euler", e)
            distance = 1.25  # captions ride close to the lens in wides, above the floor
        else:
            other = [b for b in actors.values() if b is not a][0]
            toward = 1 if other["x"] > a["x"] else -1
            head = (a["x"], 0, 1.62)
            if kind == "medium":  # over the listener's shoulder
                start = (other["x"] + toward * 0.5, -0.85, 1.66)
                end_loc = (other["x"] + toward * 0.45, -0.8, 1.66)
            elif kind == "close":
                start = (a["x"] + toward * 1.3, -1.05, 1.64)
                end_loc = (a["x"] + toward * 1.12, -0.9, 1.64)
            else:  # reaction
                start = (a["x"] + toward * 1.15, -1.0, 1.62)
                end_loc = (a["x"] + toward * 1.08, -0.95, 1.62)
            look(cam, start, head)
            key(cam, "location", s); key(cam, "rotation_euler", s)
            look(cam, end_loc, head)
            key(cam, "location", e); key(cam, "rotation_euler", e)
            cam_data.dof.use_dof = True
            cam_data.dof.focus_object = a["focus"]
            cam_data.dof.aperture_fstop = 2.4 if kind == "close" else 3.2
            distance = (Vector(start) - Vector(head)).length
        m = bpy.context.scene.timeline_markers.new(shot["id"], frame=s)
        m.camera = cam
        cams[shot["id"]] = (cam, distance)
    return cams

def caption(name, text, cam, distance, lens, frames, top=False, size_scale=1.0):
    d = max(0.6, distance * 0.78)
    vw, vh = view_size(lens, d)
    cu = bpy.data.curves.new(name, type="FONT")
    cu.body = text
    cu.align_x = "CENTER"
    cu.align_y = "CENTER"
    cu.size = vw * (0.072 if VERTICAL else 0.042) * size_scale
    cu.space_line = 0.95
    cu.text_boxes[0].width = vw * 0.86
    cu.text_boxes[0].x = -vw * 0.43
    cu.extrude = 0.0
    cu.offset = 0.0
    ob = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(material("CaptionInk", "#ffffff", 0.5, emit=1.6))
    ob.parent = cam
    ob.location = (0, vh * (0.36 if top else -0.31), -d)
    # a fattened black copy just behind the text is the outline
    outline_data = cu.copy()
    outline_data.offset = cu.size * 0.06
    outline_data.materials.clear()
    outline_data.materials.append(material("CaptionOutline", "#000000", 1.0))
    shadow = bpy.data.objects.new(name + "_outline", outline_data)
    bpy.context.scene.collection.objects.link(shadow)
    shadow.parent = cam
    shadow.location = (0, ob.location[1], -d - 0.003)
    for o in (ob, shadow):
        # seen by the camera only: no reflections, shadows or light on the set
        for attr in ("visible_shadow", "visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter"):
            if hasattr(o, attr):
                setattr(o, attr, False)
    s, e = frames
    for o in (ob, shadow):
        for fr, hidden in ((1, True), (s, False), (e, True)):
            o.hide_render = hidden
            o.hide_viewport = hidden
            key(o, "hide_render", fr)
            key(o, "hide_viewport", fr)

def build_captions(shots, lines, cams):
    by_line = {}
    for shot in shots:
        for lid in shot.get("line_ids", []):
            by_line[lid] = shot["id"]
    for line in lines:
        sid = by_line.get(line["id"])
        if not sid or "start_frame" not in line:
            continue
        cam, distance = cams[sid]
        caption("Caption_" + line["id"], line["text"], cam, distance, cam.data.lens, (F(line["start_frame"]), F(line["end_frame"]) + 2))
    first = shots[0]
    cam, distance = cams[first["id"]]
    caption("Title", P.get("title") or "", cam, distance, cam.data.lens, (1, min(F(first["end_frame"]), int(FPS * 2.4))), top=True, size_scale=1.5)

def build_audio(lines):
    scene = bpy.context.scene
    se = scene.sequence_editor_create()
    strips = se.strips if hasattr(se, "strips") else se.sequences
    n = 0
    for i, line in enumerate(lines):
        audio = line.get("audio")
        if not audio or "start_frame" not in line:
            continue
        path = os.path.join(ROOT, audio)
        if not os.path.exists(path):
            continue
        strips.new_sound("Line_" + line["id"], path, channel=1 + i % 2, frame_start=F(line["start_frame"]))
        n += 1
    return n

def render_settings(scene):
    r = scene.render
    r.engine = "BLENDER_EEVEE"
    w, h = SIZES[(QUALITY, VERTICAL)]
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    r.fps = FPS
    try:
        scene.eevee.taa_render_samples = SAMPLES[QUALITY]
    except Exception:
        pass
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    r.use_sequencer = False  # picture comes from the cameras; the sequencer holds the dialogue audio

# ---------------------------------------------------------------- modes

def build():
    clear()
    scene = bpy.context.scene
    scene.name = "Studio"
    total = int(P.get("total_frames") or 0)
    shots, lines, cast = P.get("shots", []), P.get("lines", []), P.get("cast", [])
    if total <= 0 or not shots or len(cast) < 2:
        raise RuntimeError("project.json has no timed shots or cast; run the earlier steps first")
    place = P.get("place") or {}
    mood = MOODS.get(P.get("genre"), MOODS["drama"])
    steps = 7 + len(shots)
    progress(0, steps, "Building the set")
    build_world(place, mood)
    build_set(place, mood)
    props_for(place, [], mood)
    progress(1, steps, "Lighting")
    build_lights(place, mood)
    progress(2, steps, "Casting the actors")
    spread = 0.58 if VERTICAL else 0.78
    actors = {cast[0]["id"]: build_actor(cast[0], -spread, 1), cast[1]["id"]: build_actor(cast[1], spread, -1)}
    progress(3, steps, "Blocking the performance")
    animate(actors, lines, total)
    progress(4, steps, "Placing cameras")
    cams = build_cameras(shots, actors)
    build_captions(shots, lines, cams)
    n = build_audio(lines)
    scene.frame_start, scene.frame_end = 1, F(total) + 1
    scene.camera = cams[shots[0]["id"]][0]
    render_settings(scene)
    progress(5, steps, "Saving master.blend (%d dialogue clips)" % n)
    blend = os.path.join(ROOT, "master.blend")
    if os.path.exists(blend):
        os.replace(blend, os.path.join(ROOT, "master.prev.blend"))
    bpy.ops.wm.save_as_mainfile(filepath=blend, compress=True)
    try:
        bpy.ops.file.make_paths_relative()
        bpy.ops.wm.save_mainfile(compress=True)
    except Exception as ex:
        say("STUDIO_WARN relative paths:", ex)
    progress(6, steps, "Exporting scene.glb")
    try:
        bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT, "scene.glb"), export_format="GLB", export_cameras=True, export_animations=True)
    except Exception as ex:
        say("STUDIO_WARN glb export:", ex)
    r = scene.render
    r.resolution_percentage = 60
    for i, shot in enumerate(shots):
        progress(7 + i, steps, "Storyboard frame %d of %d" % (i + 1, len(shots)))
        mid = (F(shot["start_frame"]) + F(shot["end_frame"])) // 2
        if shot.get("line_ids"):
            first = next((l for l in lines if l["id"] == shot["line_ids"][0]), None)
            if first and "start_frame" in first:
                mid = F(first["start_frame"]) + max(2, (F(first["end_frame"]) - F(first["start_frame"])) // 2)
        scene.frame_set(mid)
        scene.camera = cams[shot["id"]][0]
        r.image_settings.file_format = "PNG"
        r.filepath = os.path.join(ROOT, "shot_%s.png" % shot["id"])
        bpy.ops.render.render(write_still=True)
    progress(steps, steps, "Scene ready")

def render():
    blend = os.path.join(ROOT, "master.blend")
    bpy.ops.wm.open_mainfile(filepath=blend)
    scene = bpy.context.scene
    render_settings(scene)
    r = scene.render
    try:
        r.image_settings.media_type = "VIDEO"
    except Exception:
        pass
    r.image_settings.file_format = "FFMPEG"
    r.ffmpeg.format = "MPEG4"
    r.ffmpeg.codec = "H264"
    try:
        r.ffmpeg.constant_rate_factor = "HIGH" if QUALITY == "final" else "MEDIUM"
    except Exception:
        pass
    r.ffmpeg.audio_codec = "AAC"
    r.ffmpeg.audio_bitrate = 160
    r.ffmpeg.audio_mixrate = 48000
    r.ffmpeg.audio_channels = "STEREO"
    # Blender 5.x writes a silent AAC track when sequencer post-processing is off. The sequencer holds only the
    # dialogue (sound strips), so turning it on adds the mix and leaves the camera picture as it is. An owner edit
    # that adds a picture strip would replace the cameras, so refuse that instead of rendering the wrong thing.
    se = scene.sequence_editor
    strips = list(se.strips_all if hasattr(se, "strips_all") else se.sequences_all) if se else []
    picture = [s.name for s in strips if s.type != "SOUND" and not s.mute]
    if picture:
        raise RuntimeError("master.blend has picture strips in the sequencer (%s); mute or remove them" % ", ".join(picture[:5]))
    r.use_sequencer = True
    out = os.path.join(ROOT, "drama.mp4")
    tmp = os.path.join(ROOT, "drama.rendering.mp4")
    for f in (tmp,):
        if os.path.exists(f):
            os.remove(f)
    r.filepath = tmp
    r.use_file_extension = False
    total = scene.frame_end - scene.frame_start + 1
    def tick(sc, *rest):
        progress(sc.frame_current - sc.frame_start + 1, total, "Frame %d of %d" % (sc.frame_current - sc.frame_start + 1, total))
    bpy.app.handlers.render_post.append(tick)
    progress(0, total, "Rendering %d frames" % total)
    bpy.ops.render.render(animation=True)
    if not os.path.exists(tmp):
        raise RuntimeError("Blender wrote no video file")
    os.replace(tmp, out)
    progress(total, total, "Video ready")

try:
    if MODE == "build":
        build()
    elif MODE == "render":
        render()
    else:
        raise RuntimeError("unknown mode " + MODE)
except Exception as ex:
    traceback.print_exc()
    say("STUDIO_ERROR", str(ex).replace("\n", " ")[:300])
    raise
