# EquityNet Studio episode builder for Blender 5.1+ (headless). Production tooling, not part of the shipped app.
#
#   blender -b --factory-startup --python episode_build.py -- <production dir> --floor6 <floor-06 glb>
#           [--range proof|full] [--quality final|draft] [--render] [--blend name.blend]
#
# Reads <production dir>/episode.json (mccluster-episode/1), timeline.json (mccluster-timeline/1), takes.json (which
# performance drives each actor: scratch curves or a captured take) and audio. Builds every set at its own world offset,
# one face-rigged actor instance per actor per set, one camera per shot cut by timeline markers, captions, screen
# inserts, and the sound (song segments per the music plan, dialogue, effects). Facial performance is keyframed on
# named custom properties (ARKit names) on each actor's root, which drive the face through simple driver expressions:
# the keys stay editable in the Graph Editor and a new take can replace them without touching the rig.
import bpy, sys, os, json, math, random, hashlib, traceback
from mathutils import Vector, Matrix

def say(*a):
    print(*a, flush=True)

argv = sys.argv[sys.argv.index("--") + 1:]
PROD = argv[0]
def opt(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default
FLOOR6_GLB = opt("--floor6")
RANGE = opt("--range", "full")
QUALITY = opt("--quality", "draft")
DO_RENDER = "--render" in argv
BLEND_NAME = opt("--blend", "get-it-back_%s.blend" % RANGE)

EP = json.load(open(os.path.join(PROD, "episode.json"), encoding="utf-8"))
# "builder": "data/1" episodes drive inserts, room tone and directed business from shot fields instead of the
# GET IT BACK 120-second shot ids, and get per-shot renders (rerender one shot, re-cut, no full rebuild).
DATA = EP.get("builder") == "data/1"
SHOT_RENDER = opt("--render-shots")          # "all" or comma-separated shot ids; data episodes only
REACTIONS_PATH = os.path.join(PROD, "studio", "reactions.json")
REACTIONS = json.load(open(REACTIONS_PATH, encoding="utf-8")) if os.path.exists(REACTIONS_PATH) else {"shots": {}}
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
TL = json.load(open(os.path.join(PROD, "timeline.json"), encoding="utf-8"))
TAKES_PATH = os.path.join(PROD, "takes.json")
TAKES = json.load(open(TAKES_PATH, encoding="utf-8")) if os.path.exists(TAKES_PATH) else {"actors": {}}
SFX = json.load(open(os.path.join(PROD, "audio", "sfx", "sfx.json"), encoding="utf-8"))
FPS = TL["fps"]
F = lambda seconds: int(round(seconds * FPS)) + 1
SHOT = {s["id"]: s for s in EP["shots"]}
TSHOT = {s["id"]: s for s in TL["shots"]}
LINES = {l["id"]: l for l in EP["lines"]}
CAST = {c["id"]: c for c in EP["cast"]}
FT = 0.3048

# ------------------------------------------------------------------ materials and primitives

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
    rgb = lin(hexcol)
    m.diffuse_color = rgb + (1.0,)
    tree = getattr(m, "node_tree", None)
    if tree is None:
        try:
            m.use_nodes = True
            tree = m.node_tree
        except Exception:
            tree = None
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if tree else None
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgb + (1.0,)
        bsdf.inputs["Roughness"].default_value = rough
        bsdf.inputs["Metallic"].default_value = metal
        if emit > 0:
            bsdf.inputs["Emission Color"].default_value = rgb + (1.0,)
            bsdf.inputs["Emission Strength"].default_value = emit
        if alpha < 1.0:
            bsdf.inputs["Alpha"].default_value = alpha
            blended(m)
    return m

def blended(m):
    """Glass without EEVEE's dithered-alpha noise."""
    for attr, value in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
        try:
            setattr(m, attr, value)
        except Exception:
            pass
    try:
        m.use_backface_culling = False
    except Exception:
        pass

COLL = {}
def collection(name):
    if name not in COLL:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
        COLL[name] = c
    return COLL[name]

CURRENT = {"coll": None, "origin": Vector((0, 0, 0))}
def place(o):
    if CURRENT["coll"] is not None:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        CURRENT["coll"].objects.link(o)
    return o

def prim(kind, loc, scale=(1, 1, 1), rot=(0, 0, 0), mat=None, name=None, parent=None, seg=24, bevel=0.0, world=True):
    p = (Vector(loc) + CURRENT["origin"]) if (world and parent is None) else Vector(loc)
    if kind == "cube":
        bpy.ops.mesh.primitive_cube_add(size=1, location=p, rotation=rot)
    elif kind == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=seg, ring_count=max(8, seg // 2), location=p, rotation=rot)
    elif kind == "cyl":
        bpy.ops.mesh.primitive_cylinder_add(radius=1, depth=1, vertices=seg, location=p, rotation=rot)
    else:
        bpy.ops.mesh.primitive_plane_add(size=1, location=p, rotation=rot)
    o = bpy.context.active_object
    o.scale = scale
    if name:
        o.name = name
    if mat:
        o.data.materials.append(mat)
    if kind in ("sphere", "cyl"):
        bpy.ops.object.shade_smooth()
    if bevel > 0:
        b = o.modifiers.new("Bevel", "BEVEL"); b.width = bevel; b.segments = 2
    if parent:
        o.parent = parent
    return place(o)

def empty(name, loc, parent=None, rot=(0, 0, 0), world=True):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.location = (Vector(loc) + CURRENT["origin"]) if (world and parent is None) else Vector(loc)
    e.rotation_euler = rot
    e.empty_display_size = 0.1
    if parent:
        e.parent = parent
    return place(e)

def light(kind, loc, energy, color="#ffffff", size=1.0, target=None, name=None):
    data = bpy.data.lights.new(name or kind, kind)
    data.energy = energy
    data.color = lin(color)
    if kind == "AREA":
        data.size = size
    if kind == "SPOT":
        data.spot_size = math.radians(70)
    o = bpy.data.objects.new(name or kind, data)
    bpy.context.scene.collection.objects.link(o)
    o.location = Vector(loc) + CURRENT["origin"]
    if target is not None:
        o.rotation_euler = (Vector(target) + CURRENT["origin"] - o.location).to_track_quat("-Z", "Y").to_euler()
    return place(o)

def text_obj(name, body, loc, size, rot=(math.pi / 2, 0, 0), color="#e8f4ff", emit=2.0, align="CENTER", parent=None, world=True):
    cu = bpy.data.curves.new(name, type="FONT")
    cu.body = body
    cu.size = size
    cu.align_x = align
    cu.align_y = "CENTER"
    o = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(o)
    o.data.materials.append(material("Text_" + color, color, 0.5, emit=emit))
    o.location = (Vector(loc) + CURRENT["origin"]) if (world and parent is None) else Vector(loc)
    o.rotation_euler = rot
    if parent:
        o.parent = parent
    for attr in ("visible_shadow", "visible_diffuse", "visible_glossy"):
        if hasattr(o, attr):
            setattr(o, attr, False)
    return place(o)

def key(obj, path, frame, index=-1):
    obj.keyframe_insert(data_path=path, frame=frame, index=index)

def show_between(objs, start, end):
    for o in objs:
        for fr, hidden in ((1, True), (start, False), (end, True)):
            o.hide_render = hidden
            o.hide_viewport = hidden
            key(o, "hide_render", fr)
            key(o, "hide_viewport", fr)

def fcurve(obj, path, index=0):
    ad = obj.animation_data
    act = ad.action if ad else None
    if act is None:
        return None
    try:
        from bpy_extras import anim_utils
        cb = anim_utils.action_get_channelbag_for_slot(act, ad.action_slot)
        if cb is not None:
            return cb.fcurves.find(path, index=index)
    except Exception:
        pass
    try:
        return act.fcurves.find(path, index=index)
    except Exception:
        return None

def bulk_keys(obj, path, index, frames, values):
    """Many keys at once: one keyframe_insert creates the curve, then the points are added in bulk."""
    if not frames:
        return
    prop = path[2:-2] if path.startswith('["') else None
    if prop:
        obj[prop] = values[0]
    key(obj, path, frames[0], index=-1 if prop else index)
    fc = fcurve(obj, path, 0 if prop else index)
    if fc is None:  # no channelbag access in this Blender: insert one by one
        for f, v in zip(frames, values):
            obj[prop] = v
            key(obj, path, f)
        return
    fc.keyframe_points.clear()
    fc.keyframe_points.add(len(frames))
    co = []
    for f, v in zip(frames, values):
        co += [f, v]
    fc.keyframe_points.foreach_set("co", co)
    for kp in fc.keyframe_points:
        kp.interpolation = "LINEAR"
    fc.update()

# ------------------------------------------------------------------ actors with a face rig

SKIN = {"deep": "#4a2c1d", "brown": "#7a4b30", "tan": "#b98260", "light": "#e5b99a"}
HAIR = {"black": "#141110", "brown": "#4b2f1e", "blonde": "#c9a35d", "red": "#8a3b1f", "gray": "#8f8d8a"}
FACE = ["jawOpen", "mouthSmile", "mouthFrown", "mouthPucker", "eyeBlinkL", "eyeBlinkR", "browInnerUp", "browDown",
        "browOuterUp", "eyeWide", "cheekSquint", "headYaw", "headPitch", "headRoll", "lookAway", "phone"]

def driver(obj, path, index, expr, props):
    d = obj.driver_add(path, index).driver
    d.type = "SCRIPTED"
    for var_name, (target, prop) in props.items():
        v = d.variables.new()
        v.name = var_name
        v.type = "SINGLE_PROP"
        v.targets[0].id = target
        v.targets[0].data_path = '["%s"]' % prop
    d.expression = expr

ARM_UPPER, ARM_FORE = 0.29, 0.29   # shoulder -> elbow, elbow -> hand centre (0.58 m hanging, as before)

def phone_pose(side):
    """Two-bone solve for the phone arm in actor space (x forward, y left, z up; before the actor's scale).
    Returns shoulder Euler, elbow Euler (local to the posed shoulder) and the phone's place and rotation in the elbow's
    space, so the hand sits at the ear beside the head and the phone lies between hand and cheek."""
    s = 1 if side > 0 else -1
    S = Vector((0.0, s * 0.27, 1.38))            # shoulder: spine 0.86 + 0.52
    H = Vector((0.02, s * 0.215, 1.62))          # hand centre beside the ear (head centre 1.67, half-width 0.14)
    reach = (H - S).length
    a, b = ARM_UPPER, ARM_FORE
    cos_s = max(-1.0, min(1.0, (a * a + reach * reach - b * b) / (2 * a * reach)))
    axis = (H - S).normalized()
    pole = Vector((0.75, s * 0.5, -0.45))        # elbow forward, out and down, like a held call (not a raised wing)
    pole = (pole - axis * pole.dot(axis)).normalized()
    E = S + axis * (a * cos_s) + pole * (a * math.sqrt(max(0.0, 1 - cos_s * cos_s)))
    down = Vector((0, 0, -1))
    q1 = down.rotation_difference((E - S).normalized())
    fore_local = q1.inverted() @ (H - E).normalized()
    q2 = down.rotation_difference(fore_local)
    # phone: long axis from above the ear toward the mouth, thin side against the cheek
    P = H + Vector((0.015, -s * 0.05, 0.0))
    z = Vector((-0.35, 0, 0.94)).normalized(); y = Vector((0, s, 0)); x = y.cross(z).normalized(); y = z.cross(x)
    m = Matrix((x, y, z)).transposed()
    q_el = q1 @ q2
    loc = q_el.inverted() @ (P - E)
    rot = (q_el.inverted() @ m.to_quaternion()).to_euler()
    return tuple(q1.to_euler()), tuple(q2.to_euler()), (tuple(loc), tuple(rot))

def build_actor(actor_id, inst, loc, yaw, phone_side=-1):
    c = CAST[actor_id]
    sc = float(c.get("scale", 1.0))
    root = empty("Actor_%s_%s" % (actor_id, inst), loc, rot=(0, 0, yaw))
    root.scale = (sc, sc, sc)
    root["actor"] = actor_id
    root["rig"] = "studio-provisional/face-1"
    root["approved"] = False
    for p in FACE:
        root[p] = 0.0
    root["cheat"] = 0.0
    skin = material("Skin_" + actor_id, SKIN.get(c.get("skin_tone"), "#7a4b30"), 0.5)
    cloth = material("Cloth_" + actor_id, c.get("color", "#556677"), 0.75)
    pants = material("Pants", "#202227", 0.8)
    hairm = material("Hair_" + actor_id, HAIR.get(c.get("hair"), "#141110"), 0.6)
    black = material("Eye", "#0a0a0a", 0.2)
    white = material("EyeWhite", "#f2efe8", 0.3)
    mouthm = material("Mouth", "#4a1a1a", 0.6)
    for s in (-1, 1):
        prim("cyl", (0, s * 0.1, 0.42), (0.075, 0.075, 0.84), mat=pants, parent=root)
        prim("cube", (0.05, s * 0.1, 0.04), (0.26, 0.11, 0.08), mat=black, parent=root, bevel=0.02)
    spine = empty("Spine_%s_%s" % (actor_id, inst), (0, 0, 0.86), parent=root)
    prim("sphere", (0, 0, 0), (0.17, 0.2, 0.12), mat=pants, parent=spine)
    torso = prim("sphere", (0, 0, 0.3), (0.19, 0.245, 0.34), mat=cloth, parent=spine)
    shoulders = []
    for s in (-1, 1):
        # two segments (upper arm, forearm) so the phone hand can reach the ear; at rest it hangs as one 0.58 m arm
        sh = empty("Shoulder_%s_%s_%d" % (actor_id, inst, s), (0, s * 0.27, 0.52), parent=spine)
        prim("cyl", (0, 0, -0.145), (0.058, 0.058, 0.29), mat=cloth, parent=sh)
        el = empty("Elbow_%s_%s_%d" % (actor_id, inst, s), (0, 0, -ARM_UPPER), parent=sh)
        prim("sphere", (0, 0, 0), (0.058, 0.058, 0.058), mat=cloth, parent=el, seg=12)
        prim("cyl", (0, 0, -0.135), (0.055, 0.055, 0.27), mat=cloth, parent=el)
        hand = prim("sphere", (0, 0, -ARM_FORE), (0.062, 0.062, 0.07), mat=skin, parent=el, seg=12)
        shoulders.append((sh, el, hand))
    neck = empty("Neck_%s_%s" % (actor_id, inst), (0, 0, 0.61), parent=spine)
    prim("cyl", (0, 0, 0.04), (0.058, 0.058, 0.12), mat=skin, parent=neck)
    prim("sphere", (0, 0, 0.2), (0.15, 0.14, 0.17), mat=skin, parent=neck)
    prim("sphere", (-0.02, 0, 0.265), (0.158, 0.152, 0.12), mat=hairm, parent=neck)
    prim("sphere", (-0.075, 0, 0.2), (0.1, 0.145, 0.13), mat=hairm, parent=neck)
    prim("sphere", (0.152, 0, 0.175), (0.022, 0.018, 0.03), mat=skin, parent=neck, seg=12)
    focus = empty("Focus_%s_%s" % (actor_id, inst), (0.1, 0, 0.2), parent=neck)
    eyes, brows = [], []
    for s, side in ((-1, "R"), (1, "L")):
        prim("sphere", (0.128, s * 0.05, 0.215), (0.012, 0.026, 0.024), mat=white, parent=neck, seg=12)
        eye = prim("sphere", (0.137, s * 0.05, 0.215), (0.012, 0.016, 0.02), mat=black, parent=neck, seg=12)
        driver(eye, "scale", 2, "0.02*max(0.08, 1 - b) * (1 + 0.25*w)", {"b": (root, "eyeBlink" + side), "w": (root, "eyeWide")})
        brow = prim("cube", (0.14, s * 0.052, 0.255), (0.012, 0.045, 0.009), mat=hairm, parent=neck, bevel=0.003)
        driver(brow, "location", 2, "0.255 + 0.016*u + 0.008*o - 0.008*d", {"u": (root, "browInnerUp"), "o": (root, "browOuterUp"), "d": (root, "browDown")})
        driver(brow, "rotation_euler", 0, "%d*(0.35*u - 0.4*d)" % s, {"u": (root, "browInnerUp"), "d": (root, "browDown")})
        eyes.append(eye); brows.append(brow)
    mouth = prim("sphere", (0.141, 0, 0.13), (0.006, 0.04, 0.004), mat=mouthm, parent=neck, seg=12)
    driver(mouth, "scale", 2, "0.004 + 0.026*j", {"j": (root, "jawOpen")})
    driver(mouth, "scale", 1, "0.04*(1 + 0.35*s - 0.35*p)", {"s": (root, "mouthSmile"), "p": (root, "mouthPucker")})
    driver(mouth, "location", 2, "0.13 + 0.004*s - 0.006*f - 0.006*j", {"s": (root, "mouthSmile"), "f": (root, "mouthFrown"), "j": (root, "jawOpen")})
    # head pose from the performance, on top of the actor's facing toward camera ("cheat") and any directed look-away
    driver(neck, "rotation_euler", 2, "c + y + a", {"c": (root, "cheat"), "y": (root, "headYaw"), "a": (root, "lookAway")})
    driver(neck, "rotation_euler", 1, "p", {"p": (root, "headPitch")})
    driver(neck, "rotation_euler", 0, "r", {"r": (root, "headRoll")})
    # phone pose: the arm on the side away from camera bends at the elbow and puts the hand at the ear, beside the head
    # and never in front of the face; driven by one 0..1 control (the old single-segment pose left the hand ~0.28 m in
    # front of the forehead, which covered the face from every camera)
    sh, el, hand = shoulders[0 if phone_side < 0 else 1]
    r_sh, r_el, (phone_loc, phone_rot) = phone_pose(phone_side)
    for i in range(3):
        driver(sh, "rotation_euler", i, "%.4f*k" % r_sh[i], {"k": (root, "phone")})
        driver(el, "rotation_euler", i, "%.4f*k" % r_el[i], {"k": (root, "phone")})
    phone = prim("cube", phone_loc, (0.075, 0.03, 0.15), rot=phone_rot, mat=material("PhoneBody", "#111214", 0.3), parent=el, bevel=0.005)
    driver(phone, "scale", 0, "0.075*k", {"k": (root, "phone")})
    return {"root": root, "spine": spine, "torso": torso, "neck": neck, "focus": focus, "phone": phone, "actor": actor_id, "inst": inst, "yaw": yaw}

# ------------------------------------------------------------------ sets

SETS = {}
SET_ORIGIN = {"floor6": (0, 0, 0), "rv": (200, 0, 0), "rv_night": (240, 0, 0), "street": (300, 0, 0), "jail": (400, 0, 0),
              "lot": (500, 0, 0), "lot_empty": (500, 0, 0), "porch": (650, 0, 0), "sickfilet": (800, 0, 0), "rehab": (900, 0, 0)}

def begin_set(name):
    CURRENT["coll"] = collection("SET_" + name)
    CURRENT["origin"] = Vector(SET_ORIGIN[name])

def fix_vertex_colors(objs):
    """trimesh writes face colours as a colour attribute; give those meshes a material that shows it."""
    mats = {}
    for o in objs:
        if o.type != "MESH" or not o.data.color_attributes:
            continue
        ca = o.data.color_attributes[0]
        attr = ca.name
        try:
            glass = len(ca.data) > 0 and ca.data[0].color[3] < 0.99
        except Exception:
            glass = False
        k = (attr, glass)
        m = mats.get(k)
        if m is None:
            m = bpy.data.materials.new("F6_ColorAttr_%s%s" % (attr, "_glass" if glass else ""))
            try:
                m.use_nodes = True
            except Exception:
                pass
            nt = m.node_tree
            bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
            node = nt.nodes.new("ShaderNodeVertexColor")
            node.layer_name = attr
            nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
            bsdf.inputs["Roughness"].default_value = 0.6
            if glass:
                bsdf.inputs["Alpha"].default_value = 0.22
                bsdf.inputs["Roughness"].default_value = 0.08
                blended(m)
            mats[k] = m
        o.data.materials.clear()
        o.data.materials.append(m)

def build_floor6():
    begin_set("floor6")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=FLOOR6_GLB)
    new = [o for o in bpy.data.objects if o not in before]
    root = empty("Floor6_Root_CoreV2", (0, 0, 0))
    for o in new:
        if o.parent is None:
            o.parent = root
        place(o)
    root.rotation_euler = (-math.pi / 2, 0, 0)   # trimesh is Z-up inside a Y-up glTF
    bpy.context.view_layer.update()
    fix_vertex_colors(new)
    def center(prefix):
        pts = [o.matrix_world @ Vector(c) for o in new if o.name.startswith(prefix) and o.type == "MESH" for c in o.bound_box]
        return sum(pts, Vector()) / len(pts) if pts else None
    halo = center("F6-HALO-GLOBE-01") or Vector((55 * FT, 12 * FT, 8.25 * FT))
    bench = center("F6-HALO-VIEW-BENCH-01") or halo + Vector((-2.0, 1.5, -2.0))
    bench.z = 0
    # Matthew stands just in front of the Halo view bench, facing the globe
    to_globe = Vector((halo.x - bench.x, halo.y - bench.y, 0)).normalized()
    m_pos = bench + to_globe * 0.55
    yaw = math.atan2(to_globe.y, to_globe.x)
    side = Vector((-to_globe.y, to_globe.x, 0))
    panel_c = m_pos + to_globe * 1.15 + side * 0.25 + Vector((0, 0, 1.55))
    # the archive panel the Halo projects (an owner-tier view of an archived file)
    CURRENT["origin"] = Vector((0, 0, 0))
    panel = prim("plane", panel_c, (0.95, 0.56, 1), rot=(math.pi / 2, 0, yaw + math.pi / 2), mat=material("HaloPanel", "#0e2a33", 0.3, emit=0.9), name="HaloArchivePanel")
    for o in new:
        if o.name.startswith("F6-HALO-GLOBE-01::sphere"):
            o.data.materials.clear(); o.data.materials.append(material("HaloGlobe", "#2c5f73", 0.35, emit=1.2))
    globe_spin = empty("HaloSpin", halo)
    # warm practicals for the night penthouse plus a key on Matthew
    light("AREA", m_pos + side * 1.6 + to_globe * 0.8 + Vector((0, 0, 2.6)), 220, "#ffd9b0", 1.5, target=m_pos + Vector((0, 0, 1.5)), name="F6_Key")
    light("AREA", m_pos - side * 2.2 - to_globe * 0.5 + Vector((0, 0, 2.2)), 90, "#9fb7ff", 2.5, target=m_pos + Vector((0, 0, 1.4)), name="F6_Fill")
    light("POINT", halo, 120, "#7fd6ff", name="F6_HaloGlow")
    light("AREA", Vector((36 * FT, 30 * FT, 3.2)), 900, "#fff1dc", 8.0, target=Vector((36 * FT, 30 * FT, 0)), name="F6_General")
    SETS["floor6"] = {"actors": {"matthew": (m_pos, yaw)}, "halo": halo, "panel": panel, "panel_c": panel_c, "to_globe": to_globe, "side": side,
                      "front": -side, "m_pos": m_pos}

def build_rv(name, night):
    begin_set(name)
    wall = material("RV_Wall_%s" % name, "#c9bfae" if not night else "#8b8273", 0.8)
    trim = material("RV_Trim", "#5a4632", 0.6)
    prim("cube", (0, 0, -0.05), (7.2, 2.5, 0.1), mat=material("RV_Floor", "#5d5145", 0.7))
    prim("cube", (0, 0, 2.15), (7.2, 2.5, 0.1), mat=wall)
    for s in (-1, 1):
        prim("cube", (0, s * 1.25, 1.05), (7.2, 0.08, 2.2), mat=wall)
        prim("cube", (s * 3.6, 0, 1.05), (0.08, 2.5, 2.2), mat=wall)
        sky = "#9cc3e6" if not night else "#16203a"
        prim("plane", (-1.0, s * 1.2, 1.35), (1.3, 0.55, 1), rot=(math.pi / 2, 0, 0), mat=material("RV_Window_%s" % name, sky, 0.3, emit=2.2 if not night else 0.5))
    prim("cube", (-1.0, 0, 0.74), (0.9, 0.75, 0.05), mat=trim, bevel=0.01)       # dinette table
    prim("cyl", (-1.0, 0, 0.36), (0.05, 0.05, 0.72), mat=trim)
    for s in (-1, 1):
        prim("cube", (-1.0, s * 0.85, 0.42), (1.0, 0.45, 0.12), mat=material("RV_Seat", "#7a5d4a", 0.9), bevel=0.04)
        prim("cube", (-1.0, s * 1.08, 0.78), (1.0, 0.1, 0.6), mat=material("RV_Seat", "#7a5d4a", 0.9), bevel=0.04)
    door = prim("cube", (2.6, -1.22, 1.0), (0.75, 0.06, 1.95), mat=material("RV_Door", "#6f6658", 0.6), name="RV_Door_%s" % name)
    prim("cube", (2.0, 0.9, 0.46), (1.2, 0.6, 0.92), mat=material("RV_Counter", "#b8b0a2", 0.4), bevel=0.01)
    phone = prim("cube", (-0.85, 0.1, 0.785), (0.06, 0.11, 0.02), mat=material("OldPhone", "#202326", 0.4), name="OldPhone_%s" % name, bevel=0.004)
    screen = prim("plane", (-0.85, 0.1, 0.797), (0.045, 0.07, 1), mat=material("OldPhoneScreen", "#a8e0ff", 0.3, emit=3.0 if not night else 4.0), name="OldPhoneScreen_%s" % name)
    k = 0.7 if night else 1.0
    light("AREA", (-1.0, 0, 2.05), 120 * k, "#ffd2a0" if night else "#fff1dc", 1.2, target=(-1.0, 0, 0), name="RV_Dome_%s" % name)
    light("AREA", (0.6, -0.9, 1.9), 60 * k, "#ffe0b8", 0.8, target=(-1.0, 0, 1.4), name="RV_Key_%s" % name)
    if not night:
        light("AREA", (-1.0, 1.3, 1.4), 80, "#bcd8ff", 1.2, target=(-1.0, 0, 1.3), name="RV_Window_Light")
    actors = {"matthew": (Vector((-1.0, -0.62, 0)) + CURRENT["origin"], math.pi / 2), "dave": (Vector((-1.0, 0.62, 0)) + CURRENT["origin"], -math.pi / 2)}
    if night:
        actors = {"matthew": (Vector((-1.0, -0.62, 0)) + CURRENT["origin"], math.pi / 2), "yaya": (Vector((0.4, 0.62, 0)) + CURRENT["origin"], -math.pi / 2 - 0.4),
                  "alex": (Vector((0.6, -0.62, 0)) + CURRENT["origin"], math.pi / 2 + 0.4)}
    SETS[name] = {"actors": actors, "door": door, "phone": phone, "screen": screen, "front": Vector((1, 0, 0)), "table": Vector((-0.85, 0.1, 0.8)) + CURRENT["origin"]}

def build_street():
    begin_set("street")
    prim("plane", (0, 0, 0), (60, 60, 1), mat=material("Asphalt", "#1d1f23", 0.85))
    prim("cube", (0, 4.0, 2.5), (14, 0.3, 5.0), mat=material("HouseSiding", "#3a3e46", 0.85))
    door = prim("cube", (0, 3.82, 1.05), (0.95, 0.08, 2.1), mat=material("HouseDoor", "#4a2f22", 0.6), name="StreetDoor")
    prim("plane", (1.8, 3.83, 1.6), (1.0, 0.8, 1), rot=(math.pi / 2, 0, 0), mat=material("HouseWindow", "#ffcf7a", 0.3, emit=2.0))
    light("POINT", (0.9, 3.4, 2.3), 60, "#ffc27a", name="PorchLamp")
    body = material("TailCar", "#2a2d33", 0.3, metal=0.5)
    car = empty("CarAway", (0, -2.0, 0))
    prim("cube", (0, 0, 0.55), (1.7, 3.8, 0.6), mat=body, parent=car, bevel=0.1)
    prim("cube", (0, 0.2, 1.05), (1.5, 2.0, 0.5), mat=material("CarGlass", "#121820", 0.1, metal=0.3), parent=car, bevel=0.1)
    for s in (-1, 1):
        prim("plane", (s * 0.6, -1.91, 0.7), (0.3, 0.12, 1), rot=(math.pi / 2, 0, 0), mat=material("TailLight", "#ff2a2a", 0.3, emit=12.0), parent=car)
    light("AREA", (6, -6, 6), 400, "#7f9fd8", 6, target=(0, 0, 0), name="Street_Moon")
    SETS["street"] = {"door": door, "car": car}

def build_jail():
    begin_set("jail")
    prim("plane", (0, 0, 0), (12, 12, 1), mat=material("JailFloor", "#6e6a62", 0.8))
    cinder = material("Cinder", "#a8a59c", 0.9)
    prim("cube", (0, 2.2, 1.5), (6, 0.2, 3.0), mat=cinder)
    prim("cube", (-1.3, 0, 1.4), (0.15, 0.6, 2.8), mat=cinder)
    prim("cube", (1.3, 0, 1.4), (0.15, 0.6, 2.8), mat=cinder)
    prim("cube", (0, 0, 0.45), (2.6, 0.6, 0.9), mat=cinder)                       # counter wall
    prim("cube", (0, 0, 0.92), (2.6, 0.7, 0.05), mat=material("Counter", "#7d7a72", 0.5))
    prim("cube", (0, 0, 2.0), (2.45, 0.04, 1.9), mat=material("Glass", "#b9d6dc", 0.05, alpha=0.18))   # the glass
    hook_phone = prim("cube", (0.9, 0.38, 1.55), (0.06, 0.05, 0.22), mat=material("JailPhone", "#1a1a1a", 0.4), name="JailPhoneOnHook")
    prim("cyl", (0.9, 0.36, 1.25), (0.008, 0.008, 0.5), mat=material("Cord", "#222222", 0.5))
    light("AREA", (0, 1.0, 2.9), 160, "#e8f0e0", 2.5, target=(0, 1.0, 0), name="Jail_Fluor")
    light("AREA", (0, -1.2, 2.7), 60, "#d8e4d0", 2.0, target=(0, 0, 1), name="Jail_Visitor")
    SETS["jail"] = {"actors": {"dave": (Vector((0, 0.75, 0)) + CURRENT["origin"], -math.pi / 2)}, "hook_phone": hook_phone, "front": Vector((0, -1, 0))}

def build_lot():
    begin_set("lot")
    prim("plane", (0, 0, 0), (60, 60, 1), mat=material("LotAsphalt", "#3b3d41", 0.85))
    lines = material("LotLine", "#d8d4c8", 0.6)
    for k in range(-3, 4):
        prim("cube", (k * 2.8, 3.2, 0.005), (0.08, 5.0, 0.01), mat=lines)
    prim("cube", (0, 9.0, 3.0), (30, 2.0, 6.0), mat=material("Storefront", "#5d5550", 0.85))
    prim("plane", (0, 7.98, 2.0), (12, 1.6, 1), rot=(math.pi / 2, 0, 0), mat=material("StoreGlass", "#2a3540", 0.1, metal=0.3))
    paint = material("AcuraPaint", "#5a1d22", 0.25, metal=0.6)        # same colour as the missing car
    primer = material("PrimerFender", "#7d7f80", 0.8)                  # replacement fender
    car = empty("WaterburyCar", (1.4, 3.2, 0))
    prim("cube", (0, 0, 0.55), (1.75, 4.4, 0.6), mat=paint, parent=car, bevel=0.12)
    prim("cube", (0, -0.2, 1.05), (1.55, 2.2, 0.5), mat=material("CarGlass", "#121820", 0.1, metal=0.3), parent=car, bevel=0.12)
    prim("cube", (-0.86, -1.6, 0.6), (0.06, 0.95, 0.5), mat=primer, parent=car, bevel=0.03)   # front-left fender, primer grey
    for sx in (-1, 1):
        for sy in (-1, 1):
            prim("cyl", (sx * 0.82, sy * 1.45, 0.34), (0.34, 0.34, 0.22), rot=(0, math.pi / 2, 0), mat=material("Tire", "#111111", 0.9), parent=car)
    # door-jamb VIN label on the driver's side, facing out (-X); fictional digits, ending in 41 (ours ends in 62)
    plate = prim("plane", (-0.885, -0.55, 0.72), (0.34, 0.09, 1), rot=(math.pi / 2, 0, -math.pi / 2), mat=material("VinPlate", "#e9e6dc", 0.5), parent=car)
    vin = text_obj("VIN", "VIN  XXXXXXXXXXXXXX41", (-0.889, -0.55, 0.72), 0.028, rot=(math.pi / 2, 0, -math.pi / 2), color="#141414", emit=0.0, parent=car, world=False)
    sky = prim("plane", (0, 16, 8), (90, 30, 1), rot=(math.pi / 2, 0, 0), mat=material("DaySky", "#a9c7e8", 0.5, emit=1.4))
    light("SUN", (0, 0, 20), 3.2, "#fff4e0", name="Lot_Sun").rotation_euler = (math.radians(55), 0, math.radians(-35))
    actors = {"matthew": (Vector((-0.9, 1.4, 0)) + CURRENT["origin"], 0.25), "yaya": (Vector((-1.3, 0.6, 0)) + CURRENT["origin"], 0.5),
              "alex": (Vector((0.2, 1.3, 0)) + CURRENT["origin"], 0.35), "stranger": (Vector((7.5, 7.0, 0)) + CURRENT["origin"], -2.4)}
    SETS["lot"] = {"actors": actors, "car": car, "vin": vin, "front": Vector((0, -1, 0)), "empty_stall": Vector((-4.2, 3.2, 0)) + CURRENT["origin"]}

def build_porch():
    begin_set("porch")
    prim("plane", (0, 0, 0), (20, 20, 1), mat=material("Yard", "#3f4a35", 0.95))
    prim("cube", (0, 0.6, 0.15), (4.0, 2.6, 0.3), mat=material("PorchDeck", "#8a7560", 0.7))
    prim("cube", (0, 1.95, 1.6), (6, 0.2, 3.2), mat=material("PorchSiding", "#c8c2b4", 0.85))
    prim("cube", (0.9, 1.84, 1.25), (0.9, 0.06, 2.0), mat=material("PorchDoor", "#3d4a5c", 0.6))
    prim("plane", (-1.1, 1.84, 1.5), (1.0, 0.9, 1), rot=(math.pi / 2, 0, 0), mat=material("PorchWindow", "#ffe2b0", 0.3, emit=1.2))
    rail = material("Rail", "#e8e2d6", 0.6)
    for k in range(-4, 5):
        prim("cube", (k * 0.45, -0.65, 0.75), (0.05, 0.05, 0.9), mat=rail)
    prim("cube", (0, -0.65, 1.2), (4.0, 0.08, 0.06), mat=rail)
    light("POINT", (0.3, 1.6, 2.4), 70, "#ffcf8a", name="PorchLight")
    for x in (-3.0, 3.0):
        prim("plane", (x * 2.2, 3.5, 4), (8, 8, 1), rot=(math.pi / 2, 0, 0), mat=material("DuskSky", "#d9a27a", 0.5, emit=1.0))
    light("SUN", (0, 0, 20), 1.6, "#ffd8b0", name="Porch_Evening").rotation_euler = (math.radians(70), 0, math.radians(30))
    SETS["porch"] = {"actors": {"dave": (Vector((-0.2, 0.7, 0.3)) + CURRENT["origin"], -math.pi / 2 + 0.35)}, "front": Vector((0, -1, 0))}

def placeholder_tag(text):
    """Every generated set says so inside the .blend, so nobody mistakes it for an approved location."""
    SETS.setdefault("_placeholders", []).append(text)

def build_sickfilet():
    """Sick Filet: a fictional restaurant front at night (generated placeholder, not a real business)."""
    begin_set("sickfilet")
    placeholder_tag("sickfilet: generated placeholder set (fictional restaurant)")
    prim("plane", (0, 0, 0), (40, 40, 1), mat=material("SF_Sidewalk", "#4a4a4c", 0.85))
    prim("cube", (0, -3.0, 0.06), (40, 3.0, 0.12), mat=material("SF_Street", "#1d1f23", 0.85))
    prim("cube", (0, 3.2, 2.6), (12, 0.3, 5.2), mat=material("SF_Brick", "#5b3a30", 0.9))
    prim("plane", (-1.6, 3.04, 1.4), (3.2, 1.9, 1), rot=(math.pi / 2, 0, 0), mat=material("SF_Window", "#ffd08a", 0.3, emit=2.4))
    prim("cube", (1.9, 3.02, 1.1), (1.0, 0.08, 2.2), mat=material("SF_Door", "#2a1d18", 0.6))
    prim("cube", (0, 2.95, 3.35), (6.4, 0.12, 0.9), mat=material("SF_SignBoard", "#141414", 0.5))
    text_obj("SickFiletSign", "SICK FILET", (0, 2.87, 3.35), 0.55, color="#ff6a3d", emit=6.0)
    prim("cube", (0, 2.4, 3.0), (6.8, 1.0, 0.06), rot=(-0.25, 0, 0), mat=material("SF_Awning", "#7a1f1f", 0.7))
    for x in (-5.0, 5.0):
        prim("cyl", (x, -1.2, 2.0), (0.06, 0.06, 4.0), mat=material("SF_Pole", "#333333", 0.5))
        light("POINT", (x, -1.2, 4.0), 140, "#ffb46b", name="SF_Streetlamp_%d" % int(x))
    light("AREA", (-1.6, 1.5, 2.2), 160, "#ffcf8a", 3.0, target=(-0.5, 0.0, 1.4), name="SF_WindowSpill")
    light("AREA", (3.0, -4.0, 3.0), 120, "#8fa8e0", 4.0, target=(0, 0.5, 1.2), name="SF_Moon")
    actors = {"matthew": (Vector((-0.6, 0.6, 0)) + CURRENT["origin"], -math.pi / 2 + 0.5),
              "dave": (Vector((0.6, 0.7, 0)) + CURRENT["origin"], -math.pi / 2 - 0.5)}
    SETS["sickfilet"] = {"actors": actors, "front": Vector((0, -1, 0)), "sign": Vector((0, 2.87, 3.35)) + CURRENT["origin"]}

def build_rehab():
    """A rehab common room by day (generated placeholder; facility unnamed)."""
    begin_set("rehab")
    placeholder_tag("rehab: generated placeholder set (unnamed facility)")
    prim("plane", (0, 0, 0), (12, 12, 1), mat=material("RH_Floor", "#9a948a", 0.7))
    wall = material("RH_Wall", "#d8dccf", 0.9)
    prim("cube", (0, 2.4, 1.5), (8, 0.15, 3.0), mat=wall)
    prim("cube", (-3.0, 0, 1.5), (0.15, 6, 3.0), mat=wall)
    prim("plane", (0.8, 2.31, 1.6), (2.4, 1.3, 1), rot=(math.pi / 2, 0, 0), mat=material("RH_Window", "#cfe6ff", 0.3, emit=2.6))
    prim("cube", (-1.6, 1.6, 0.45), (1.4, 0.6, 0.9), mat=material("RH_Couch", "#5f7466", 0.9), bevel=0.06)
    prim("cube", (1.9, 1.7, 0.4), (0.9, 0.6, 0.8), mat=material("RH_Table", "#8a6f52", 0.6), bevel=0.02)
    prim("cube", (-2.9, 0.2, 1.7), (0.05, 1.4, 0.9), mat=material("RH_Board", "#f1efe6", 0.8))
    light("AREA", (0.8, 1.4, 2.4), 260, "#fff4e0", 3.0, target=(0, 0.2, 1.2), name="RH_Window_Light")
    light("AREA", (1.5, -2.5, 2.6), 120, "#ffe8cc", 2.5, target=(0, 0.6, 1.4), name="RH_Fill")
    SETS["rehab"] = {"actors": {"dave": (Vector((0.2, 0.9, 0)) + CURRENT["origin"], -math.pi / 2 + 0.35)}, "front": Vector((0, -1, 0))}

SET_BUILDERS = {"floor6": lambda: build_floor6(), "rv": lambda: build_rv("rv", False), "rv_night": lambda: build_rv("rv_night", True),
                "street": lambda: build_street(), "jail": lambda: build_jail(), "lot": lambda: build_lot(), "porch": lambda: build_porch(),
                "sickfilet": lambda: build_sickfilet(), "rehab": lambda: build_rehab()}

# ------------------------------------------------------------------ performance

def average(bs, a, b=None):
    return (bs.get(a, 0) + bs.get(b, 0)) / 2 if b else bs.get(a, 0)

def to_controls(fr):
    bs = fr.get("bs", {})
    h = fr.get("head", {})
    return {"jawOpen": bs.get("jawOpen", 0), "mouthSmile": average(bs, "mouthSmileLeft", "mouthSmileRight"),
            "mouthFrown": average(bs, "mouthFrownLeft", "mouthFrownRight"), "mouthPucker": max(bs.get("mouthPucker", 0), bs.get("mouthFunnel", 0)),
            "eyeBlinkL": bs.get("eyeBlinkLeft", 0), "eyeBlinkR": bs.get("eyeBlinkRight", 0), "browInnerUp": bs.get("browInnerUp", 0),
            "browDown": average(bs, "browDownLeft", "browDownRight"), "browOuterUp": average(bs, "browOuterUpLeft", "browOuterUpRight"),
            "eyeWide": average(bs, "eyeWideLeft", "eyeWideRight"), "cheekSquint": average(bs, "cheekSquintLeft", "cheekSquintRight"),
            "headYaw": h.get("yaw", 0), "headPitch": h.get("pitch", 0), "headRoll": h.get("roll", 0)}

CURVE_CACHE = {}
def curves_for(actor_id):
    sel = TAKES.get("actors", {}).get(actor_id) or {}
    path = os.path.join(PROD, sel.get("curves", "curves/curves_%s_scratch.json" % actor_id))
    if path not in CURVE_CACHE:
        doc = json.load(open(path, encoding="utf-8"))
        CURVE_CACHE[path] = ({fr["f"]: fr for fr in doc["frames"]}, doc.get("source"), os.path.relpath(path, PROD))
    return CURVE_CACHE[path]

FACE_CONTROLS = FACE[:-2]   # everything a performance drives (not lookAway / phone, which are directed business)

def face_action(root, name, keyed):
    """A separate action holding only facial controls, for an NLA strip. keyed: {control: ([frames], [values])}.
    Returns None when this Blender has no layered-action API (then the caller keys the active action)."""
    try:
        act = bpy.data.actions.new(name)
        slot = act.slots.new(id_type="OBJECT", name=root.name)
        cb = act.layers.new("Face").strips.new(type="KEYFRAME").channelbag(slot, ensure=True)
    except Exception:
        return None
    for ctl, (fs, vals) in keyed.items():
        if not fs:
            continue
        if ctl not in root.keys():
            root[ctl] = 0.0
        fc = cb.fcurves.new('["%s"]' % ctl)
        fc.keyframe_points.add(len(fs))
        co = []
        for f, v in zip(fs, vals):
            co += [f, v]
        fc.keyframe_points.foreach_set("co", co)
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"
        fc.update()
    act.use_fake_user = True
    return act

def nla_strip(root, track_name, act, start, below=None, hold=True):
    ad = root.animation_data or root.animation_data_create()
    tr = ad.nla_tracks.new(prev=below) if below is not None else ad.nla_tracks.new()
    tr.name = track_name
    st = tr.strips.new(track_name, int(start), act)
    st.blend_type = "REPLACE"
    st.extrapolation = "HOLD" if hold else "NOTHING"
    return tr, st

def apply_performance(inst, ranges, step=2):
    """Facial and head keys for the frames where this set is on camera. The keys live in their own action on an NLA
    track named "Performance", so reaction strips above it can apply, compare or be removed without touching it."""
    frames_map, source, rel = curves_for(inst["actor"])
    root = inst["root"]
    root["performance_source"] = source
    root["performance_curves"] = rel
    frames = sorted({f for a, b in ranges for f in range(max(0, a - 6), b + 6, step)})
    keyed = {}
    for ctl in FACE_CONTROLS:
        vals, fs = [], []
        for f in frames:
            fr = frames_map.get(f)
            if fr is None:
                continue
            fs.append(f + 1)                  # timeline frame 0 is Blender frame 1
            vals.append(float(to_controls(fr)[ctl]))
        keyed[ctl] = (fs, vals)
    act = face_action(root, "PERF_%s_%s" % (inst["actor"], inst["inst"]), keyed)
    if act is None:
        for ctl, (fs, vals) in keyed.items():
            if fs:
                bulk_keys(root, '["%s"]' % ctl, -1, fs, vals)
    else:
        first = min((fs[0] for fs, _ in keyed.values() if fs), default=1)
        tr, st = nla_strip(root, "Performance", act, first)
        inst["perf_track"] = tr
    root["cheat"] = 0.0

def reaction_keys(curves_path, place_frame, length_frames):
    """Curves from the face worker (frame 0 = the approved in point) placed so frame 0 lands on place_frame.
    Returns ({control: ([frames], [values])}, gaps) where gaps are the untracked frames inside the placement."""
    doc = json.load(open(curves_path, encoding="utf-8"))
    by_f = {fr["f"]: fr for fr in doc["frames"]}
    keyed = {ctl: ([], []) for ctl in FACE_CONTROLS}
    gaps = []
    n = min(length_frames, int(doc.get("length_frames", length_frames)))
    for i in range(n):
        fr = by_f.get(i)
        if fr is None:
            gaps.append(i)
            continue
        c = to_controls(fr)
        for ctl in FACE_CONTROLS:
            keyed[ctl][0].append(place_frame + i)
            keyed[ctl][1].append(float(c[ctl]))
    return keyed, gaps, n

def apply_reactions(inst_index):
    """studio/reactions.json -> one NLA track per selected reaction above the actor's Performance track. The active
    selection for a shot is unmuted; alternates are kept muted so the editor can compare by toggling mute; a reaction
    removed in review is simply absent. The source take and its curves file are never modified."""
    report = []
    for shot_id, entry in sorted(REACTIONS.get("shots", {}).items()):
        if shot_id not in TSHOT:
            continue
        sh = SHOT[shot_id]
        setn = sh["set"].replace("lot_empty", "lot")
        ts = TSHOT[shot_id]
        start, end = F(ts["start"]), F(ts["end"])
        for sel_id, item in entry.get("items", {}).items():
            inst = inst_index.get((item["actor"], setn))
            if inst is None:
                report.append({"shot": shot_id, "selection": sel_id, "error": "actor not on this set"})
                continue
            place = start + int(round(float(item.get("place_offset", 0.0)) * FPS))
            keyed, gaps, n = reaction_keys(os.path.join(PROD, item["curves"]), place, end - place)
            act = face_action(inst["root"], "RX_%s" % sel_id, keyed)
            if act is None:
                report.append({"shot": shot_id, "selection": sel_id, "error": "no layered-action API"})
                continue
            below = inst.get("rx_top") or inst.get("perf_track")
            tr, st = nla_strip(inst["root"], "RX %s %s" % (shot_id, sel_id), act, place, below=below, hold=False)
            st.blend_in = st.blend_out = 3
            st.mute = sel_id != entry.get("active")
            inst["rx_top"] = tr
            act["selection"] = sel_id
            act["take"] = item.get("take", "")
            act["source_range"] = json.dumps(item.get("source_range", {}))
            act["consent_scope"] = json.dumps(item.get("consent_scope", []))
            report.append({"shot": shot_id, "selection": sel_id, "active": not st.mute, "frames": [place, place + n - 1], "gap_frames": len(gaps)})
    bpy.context.scene["reactions"] = json.dumps(report)
    return report

def breathe(inst, ranges):
    t = inst["torso"]
    for a, b in ranges:
        for f in range(a, b + 1, int(FPS * 1.6)):
            t.scale = (0.19, 0.245, 0.34 * (1.0 if (f // int(FPS * 1.6)) % 2 == 0 else 1.025))
            key(t, "scale", f + 1)

# ------------------------------------------------------------------ cameras

def look(cam, loc, target):
    cam.location = loc
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()

def new_cam(shot_id, lens):
    data = bpy.data.cameras.new("Cam_" + shot_id)
    data.lens = lens
    data.clip_start = 0.03
    cam = bpy.data.objects.new("Cam_" + shot_id, data)
    bpy.context.scene.collection.objects.link(cam)
    collection("CAMERAS").objects.link(cam)
    bpy.context.scene.collection.objects.unlink(cam)
    return cam

def head_of(pos, yaw, scale=1.0):
    return Vector(pos) + Vector((math.cos(yaw) * 0.05, math.sin(yaw) * 0.05, 1.62 * scale))

def caller_insert_geometry():
    """Where the caller-ID insert phone sits (in Matthew's hand, chest height, screen toward his eyes) and the POV
    camera just in front of his face. Shared by the camera and the insert so they always agree."""
    p, yaw = SETS["floor6"]["actors"]["matthew"]
    sc = float(CAST["matthew"].get("scale", 1.0))
    p = Vector(p)
    fwd = Vector((math.cos(yaw), math.sin(yaw), 0)); up = Vector((0, 0, 1))
    prop = p + fwd * 0.42 * sc + up * 1.18 * sc
    cam = p + fwd * 0.26 * sc + up * 1.56 * sc
    normal = (cam - prop).normalized()
    top = (fwd - normal * fwd.dot(normal)).normalized()   # the phone's top points away from him
    right = top.cross(normal).normalized()
    rot = Matrix((right, top, normal)).transposed().to_quaternion()
    return {"prop": prop, "cam": cam, "normal": normal, "up": top, "rot": rot}

def caller_insert(start, end, suffix=""):
    """The caller-ID insert: phone, lit screen reading DAVE, and the hand holding it, visible only in this shot."""
    ci = caller_insert_geometry()
    saved = (CURRENT["coll"], CURRENT["origin"])
    CURRENT["coll"] = collection("INSERTS"); CURRENT["origin"] = Vector((0, 0, 0))
    rot = ci["rot"].to_euler()
    n, up = ci["normal"], ci["up"]
    objs = [
        prim("cube", ci["prop"], (0.075, 0.15, 0.012), rot=rot, mat=material("PhoneBody", "#111214", 0.3), name="CallerPhone" + suffix, bevel=0.005),
        prim("plane", ci["prop"] + n * 0.0065, (0.066, 0.138, 1), rot=rot, mat=material("CallerScreen", "#0d2233", 0.4, emit=1.2), name="CallerScreen" + suffix),
        prim("sphere", ci["prop"] - n * 0.05 - up * 0.035, (0.06, 0.075, 0.038), rot=rot, mat=material("Skin_matthew", "#7a4b30", 0.5), name="CallerHand" + suffix, seg=16),
        text_obj("CallerID" + suffix, "DAVE", ci["prop"] + n * 0.008 + up * 0.03, 0.02, rot=rot, color="#ffffff", emit=3.0),
        text_obj("CallerIDSub" + suffix, "incoming call", ci["prop"] + n * 0.008 + up * 0.005, 0.008, rot=rot, color="#9fd8ff", emit=2.5),
    ]
    CURRENT["coll"], CURRENT["origin"] = saved
    show_between(objs, start, end)

def camera_for(shot, inst_index):
    sid = shot["id"]; spec = shot["camera"]; st = SETS.get(shot["set"].replace("lot_empty", "lot"), {})
    ts = TSHOT[sid]; s, e = F(ts["start"]), F(ts["end"])
    kind, _, subj = spec.partition(":")
    cam = new_cam(sid, 50)
    focus = None
    def actor_pose(a):
        p, y = st["actors"][a]
        return Vector(p), y
    if kind in ("close", "medium") and subj in st.get("actors", {}):
        p, y = actor_pose(subj)
        sc = float(CAST[subj].get("scale", 1.0))
        head = head_of(p, y, sc)
        fwd = Vector((math.cos(y), math.sin(y), 0))
        front = st.get("front", Vector((0, -1, 0)))
        dirv = (fwd * 1.0 + front * 0.55).normalized()
        subj_inst = inst_index.get((subj, shot["set"].replace("lot_empty", "lot")))
        if DATA and (shot.get("pose") or {}).get(subj) and subj_inst:
            # on the phone: shoot from the free-hand side so the raised arm never crosses the face
            local_y = Vector((-math.sin(y), math.cos(y), 0))
            away = local_y if subj_inst.get("phone_side", -1) < 0 else -local_y
            dirv = (fwd * 1.0 + away * 0.6).normalized()
        dist = 1.05 if kind == "close" else 1.9
        start = head + dirv * dist + Vector((0, 0, -0.02 if kind == "close" else -0.12))
        end = head + dirv * (dist * 0.92) + Vector((0, 0, -0.02 if kind == "close" else -0.12))
        tgt = head + Vector((0, 0, -0.03 if kind == "close" else -0.22))
        cam.data.lens = 55 if kind == "close" else 38
        look(cam, start, tgt); key(cam, "location", s); key(cam, "rotation_euler", s)
        look(cam, end, tgt); key(cam, "location", e); key(cam, "rotation_euler", e)
        focus = inst_index.get((subj, shot["set"]))
        if DATA and shot["set"] != "floor6":
            # a soft key from beside the lens so faces read on the generated sets (sets sit 100 m apart, so it stays local)
            CURRENT["coll"] = collection("CAMERAS"); CURRENT["origin"] = Vector((0, 0, 0))
            side = Vector((-dirv.y, dirv.x, 0))
            light("AREA", start + side * 0.5 + Vector((0, 0, 0.35)), 22 if kind == "close" else 45, "#ffe6cc", 0.6, target=tgt, name="Key_" + sid)
            CURRENT["coll"] = None
    elif kind == "two":
        a, b = subj.split(",")
        pa, _ = actor_pose(a); pb, _ = actor_pose(b)
        mid = (pa + pb) / 2
        front = st.get("front", Vector((0, -1, 0)))
        line = (pb - pa).normalized()
        perp = Vector((-line.y, line.x, 0))
        if perp.dot(front) < 0:
            perp = -perp
        start = mid + perp * 2.3 + Vector((0, 0, 1.45))
        cam.data.lens = 24
        look(cam, start, mid + Vector((0, 0, 1.2))); key(cam, "location", s); key(cam, "rotation_euler", s)
        look(cam, start + (mid - start).normalized() * 0.2, mid + Vector((0, 0, 1.2))); key(cam, "location", e); key(cam, "rotation_euler", e)
    elif kind == "wide" and shot["set"] == "floor6":
        m = SETS["floor6"]["m_pos"]; g = SETS["floor6"]["halo"]; side = SETS["floor6"]["side"]; tg = SETS["floor6"]["to_globe"]
        # inside the plate, on the globe side (clear sightline found by ray casting the approved Floor 6)
        start = m + (tg * 0.5 - side * 0.866).normalized() * 3.0 + Vector((0, 0, 1.7))
        cam.data.lens = 22
        tgt = (m + g) / 2 + Vector((0, 0, 0.2))
        look(cam, start, tgt); key(cam, "location", s); key(cam, "rotation_euler", s)
        look(cam, start + (tgt - start).normalized() * 0.4, tgt); key(cam, "location", e); key(cam, "rotation_euler", e)
    elif spec == "insert:archive":
        # over the shoulder from the free side: the panel clear of Matthew's head (the older straight-on angle put the
        # back of his head across the whole frame)
        f6 = SETS["floor6"]; pc = f6["panel_c"]; tg = f6["to_globe"]; fr = f6["front"]
        cam.data.lens = 30
        look(cam, pc - tg * 1.25 + fr * 0.95 + Vector((0, 0, 0.12)), pc); key(cam, "location", s); key(cam, "rotation_euler", s)
        look(cam, pc - tg * 1.05 + fr * 0.85 + Vector((0, 0, 0.1)), pc); key(cam, "location", e); key(cam, "rotation_euler", e)
    elif spec == "insert:caller_id":
        # Matthew's point of view onto the insert phone in his hand (built in inserts())
        ci = caller_insert_geometry()
        cam.data.lens = 50
        look(cam, ci["cam"], ci["prop"]); key(cam, "location", s); key(cam, "rotation_euler", s)
        look(cam, ci["cam"] + (ci["prop"] - ci["cam"]) * 0.08, ci["prop"]); key(cam, "location", e); key(cam, "rotation_euler", e)
    elif spec == "insert:old_phone":
        t = SETS["rv"]["table"]
        cam.data.lens = 50
        look(cam, t + Vector((0.35, -0.25, 0.35)), t); key(cam, "location", s)
        look(cam, t + Vector((0.28, -0.2, 0.28)), t); key(cam, "location", e)
    elif spec in ("insert:phone_missed", "insert:dispatch"):
        t = SETS["rv_night"]["table"]
        cam.data.lens = 50
        look(cam, t + Vector((0.3, -0.22, 0.32)), t)
    elif spec == "door":
        o = Vector(SET_ORIGIN["rv"])
        cam.data.lens = 24
        look(cam, o + Vector((-3.0, 0.3, 1.5)), o + Vector((2.6, -1.0, 1.1)))
    elif spec == "door_slam":
        o = Vector(SET_ORIGIN["street"])
        cam.data.lens = 35
        look(cam, o + Vector((1.6, -3.0, 1.3)), o + Vector((0, 3.8, 1.1)))
    elif spec == "car_away":
        o = Vector(SET_ORIGIN["street"])
        cam.data.lens = 35
        look(cam, o + Vector((0.8, -6.5, 1.2)), o + Vector((0, 4, 0.8)))
    elif spec.startswith("glass:"):
        o = Vector(SET_ORIGIN["jail"])
        cam.data.lens = 32
        look(cam, o + Vector((0.35, -1.6, 1.55)), o + Vector((0, 0.8, 1.45))); key(cam, "location", s)
        look(cam, o + Vector((0.3, -1.3, 1.55)), o + Vector((0, 0.8, 1.45))); key(cam, "location", e)
    elif spec == "lot_wide":
        o = Vector(SET_ORIGIN["lot"])
        cam.data.lens = 22
        look(cam, o + Vector((-3.5, -4.5, 1.7)), o + Vector((0.5, 2.6, 0.9))); key(cam, "location", s)
        look(cam, o + Vector((-3.0, -3.8, 1.7)), o + Vector((0.5, 2.6, 0.9))); key(cam, "location", e)
    elif spec == "insert:vin":
        bpy.context.view_layer.update()
        v = SETS["lot"]["vin"].matrix_world.translation
        cam.data.lens = 50
        look(cam, v + Vector((-0.95, -0.25, 0.2)), v); key(cam, "location", s); key(cam, "rotation_euler", s)
        look(cam, v + Vector((-0.8, -0.2, 0.17)), v); key(cam, "location", e); key(cam, "rotation_euler", e)
    elif spec == "stranger_pov":
        o = Vector(SET_ORIGIN["lot"])
        cam.data.lens = 35
        look(cam, o + Vector((8.3, 7.9, 1.65)), o + Vector((-1.5, 0.5, 1.1)))
    elif spec == "empty_space":
        es = SETS["lot"]["empty_stall"]
        cam.data.lens = 28
        look(cam, es + Vector((0.0, -5.5, 1.5)), es + Vector((0, 0, 0.3))); key(cam, "location", s)
        look(cam, es + Vector((0.0, -4.8, 1.4)), es + Vector((0, 0, 0.3))); key(cam, "location", e)
    elif spec == "sign_wide":
        o = Vector(SET_ORIGIN[shot["set"]])
        cam.data.lens = 20
        look(cam, o + Vector((0.4, -5.6, 1.5)), o + Vector((0, 2.0, 2.2))); key(cam, "location", s); key(cam, "rotation_euler", s)
        look(cam, o + Vector((0.3, -5.0, 1.5)), o + Vector((0, 2.0, 2.2))); key(cam, "location", e); key(cam, "rotation_euler", e)
    else:
        o = Vector(SET_ORIGIN[shot["set"]])
        look(cam, o + Vector((0, -4, 1.6)), o + Vector((0, 0, 1.2)))
    if focus is not None:
        cam.data.dof.use_dof = True
        cam.data.dof.focus_object = focus["focus"]
        cam.data.dof.aperture_fstop = 2.2 if kind == "close" else 3.0
    m = bpy.context.scene.timeline_markers.new(sid, frame=s)
    m.camera = cam
    cam["shot"] = sid
    cam["note"] = shot.get("note", "")
    return cam

def view_size(lens, d):
    big = 36.0 / lens * d
    return (big * 9 / 16, big)

def caption(cam, text, start, end):
    d = 0.9
    vw, vh = view_size(cam.data.lens, d)
    cu = bpy.data.curves.new("Cap_" + cam.name, type="FONT")
    cu.body = text; cu.align_x = "CENTER"; cu.align_y = "CENTER"; cu.size = vw * 0.068
    cu.text_boxes[0].width = vw * 0.86; cu.text_boxes[0].x = -vw * 0.43
    ob = bpy.data.objects.new("Caption_" + cam.name, cu)
    collection("CAPTIONS").objects.link(ob)
    ob.data.materials.append(material("CaptionInk", "#ffffff", 0.5, emit=1.6))
    ob.parent = cam; ob.location = (0, -vh * 0.31, -d)
    out = cu.copy(); out.offset = cu.size * 0.06; out.materials.clear(); out.materials.append(material("CaptionOutline", "#000000", 1.0))
    sh = bpy.data.objects.new("CaptionOutline_" + cam.name, out)
    collection("CAPTIONS").objects.link(sh)
    sh.parent = cam; sh.location = (0, -vh * 0.31, -d - 0.003)
    # Depth of field is per camera, so a caption 0.9 m from the lens blurs whenever focus sits on a face behind it
    # (5-10 px at 720p). A shot that carries a caption keeps its framing and drops the shallow focus instead.
    cam.data.dof.use_dof = False
    for o in (ob, sh):
        for attr in ("visible_shadow", "visible_diffuse", "visible_glossy", "visible_transmission"):
            if hasattr(o, attr):
                setattr(o, attr, False)
    show_between([ob, sh], start, end)

# ------------------------------------------------------------------ inserts on screens

def panel_text(name, body, start, end, size=0.07, offset=(0, 0, 0), color="#bfefff"):
    f6 = SETS["floor6"]
    pc, tg = f6["panel_c"], f6["to_globe"]
    yaw = math.atan2(tg.y, tg.x)
    CURRENT["coll"] = collection("INSERTS"); CURRENT["origin"] = Vector((0, 0, 0))
    o = text_obj(name, body, pc - tg * 0.01 + Vector(offset), size, rot=(math.pi / 2, 0, yaw - math.pi / 2), color=color, emit=2.5)
    show_between([o], start, end)
    return o

def phone_screen_text(name, body, set_name, start, end, size=0.012, color="#dff6ff"):
    st = SETS[set_name]
    CURRENT["coll"] = collection("INSERTS"); CURRENT["origin"] = Vector((0, 0, 0))
    t = st["table"]
    o = text_obj(name, body, t + Vector((0, 0, 0.012)), size, rot=(0, 0, math.pi / 2), color=color, emit=3.0)
    show_between([o], start, end)
    return o

def build_inserts(inst_index):
    tsh = TSHOT
    def rng(*ids):
        return F(tsh[ids[0]]["start"]), F(tsh[ids[-1]]["end"])
    s, e = rng("s01")
    panel_text("ArchiveMenuTitle", "HALO  ARCHIVE", s, e, 0.06, (0, 0, 0.17))
    panel_text("ArchiveMenuItem", "> GET IT BACK", s, e, 0.075, (0, 0, -0.02), "#ffffff")
    s, e = rng("s02")
    panel_text("ArchiveOpen", "GET IT BACK", s, e, 0.09, (0, 0, 0.06), "#ffffff")
    panel_text("ArchivePlay", "PLAYING  00:00", s, e, 0.045, (0, 0, -0.12))
    s, e = rng("s35")
    panel_text("ArchivePaused", "GET IT BACK", s, e, 0.09, (0, 0, 0.06), "#ffffff")
    panel_text("ArchivePausedTime", "PAUSED  00:41", s, e, 0.045, (0, 0, -0.12), "#ffd28a")
    s0, e0 = rng("s28", "s36")
    panel_text("ArchivePausedHold", "PAUSED  00:41", s0, e0, 0.045, (0, 0, -0.12), "#ffd28a")
    # s37: the archive closes while the call stays open (the panel dims to nothing)
    s, e = rng("s37")
    panel = SETS["floor6"]["panel"]
    panel.scale = (0.95, 0.56, 1); key(panel, "scale", s + 6)
    panel.scale = (0.95, 0.0, 1); key(panel, "scale", s + 22)
    # the Halo turns slowly through the whole Floor 6 material
    spin = bpy.data.objects.get("HaloSpin")
    # caller ID: an insert phone in Matthew's hand, screen toward his eyes, seen only in s28 (the phone on the actor is
    # hidden until he answers, and once at his ear its screen faces his cheek)
    caller_insert(*rng("s28"))
    # old phone: buzz rattle and screen pulse in s03
    s, e = rng("s03")
    op = SETS["rv"]["phone"]; scr = SETS["rv"]["screen"]
    base = op.location.copy()
    for f in range(s, e, 2):
        op.location = base + Vector((random.uniform(-0.004, 0.004), random.uniform(-0.004, 0.004), 0)) * (1 if (f // 22) % 2 == 0 else 0)
        key(op, "location", f)
    op.location = base; key(op, "location", e)
    phone_screen_text("MissedCall", "1 MISSED CALL", "rv_night", *rng("s24"))
    phone_screen_text("Dispatch", "DISPATCH  HARTFORD\nRENTAL VEHICLE CRASH\nOCCUPANTS LEFT SCENE", "rv_night", *rng("s25"), size=0.009, color="#ffd28a")
    phone_screen_text("NoTracker", "FIND MY CAR\nNO DEVICE LINKED", "rv_night", *rng("s23"), size=0.011)
    # street: door slams shut, car pulls away
    s, e = rng("s11")
    door = SETS["street"]["door"]
    door.rotation_euler = (0, 0, -1.1); key(door, "rotation_euler", s)
    door.rotation_euler = (0, 0, 0); key(door, "rotation_euler", s + int(0.5 * FPS))
    s, e = rng("s12")
    car = SETS["street"]["car"]
    car.location = Vector(SET_ORIGIN["street"]) + Vector((0, -2.0, 0)); key(car, "location", s)
    car.location = Vector(SET_ORIGIN["street"]) + Vector((0, 22.0, 0)); key(car, "location", e)
    # RV door: Dave leaves
    s, e = rng("s10")
    d = SETS["rv"]["door"]
    d.location = d.location.copy(); key(d, "location", s + 20)
    d.location = d.location + Vector((0.6, 0, 0)); key(d, "location", s + 32)
    # jail phone off the hook in s14
    s, e = rng("s14")
    hp = SETS["jail"]["hook_phone"]
    show_between([hp], 1, s)
    hp.hide_render = False; hp.hide_viewport = False

def build_inserts_data(inst_index):
    """Screen inserts for data/1 episodes, keyed by each shot's "insert" field (no hard-coded shot ids)."""
    end_frame = F(TL["duration"])
    for sh in EP["shots"]:
        ins = sh.get("insert")
        if not ins:
            continue
        ts = TSHOT[sh["id"]]; s, e = F(ts["start"]), F(ts["end"])
        if ins == "archive_menu":
            panel_text("ArchiveMenuTitle_" + sh["id"], "HALO  ARCHIVE", s, e, 0.06, (0, 0, 0.17))
            panel_text("ArchiveMenuItem_" + sh["id"], "> PAST WORK", s, e, 0.075, (0, 0, -0.02), "#ffffff")
        elif ins == "archive_open":
            panel_text("ArchiveOpen_" + sh["id"], "PAST WORK", s, e, 0.09, (0, 0, 0.06), "#ffffff")
            panel_text("ArchivePlay_" + sh["id"], "PLAYING", s, e, 0.045, (0, 0, -0.12))
        elif ins == "archive_closing":
            panel = SETS["floor6"]["panel"]
            panel.scale = (0.95, 0.56, 1); key(panel, "scale", s + 6)
            panel.scale = (0.95, 0.0, 1); key(panel, "scale", s + 22)
        elif ins == "caller_dave_panel":
            panel_text("Incoming_" + sh["id"], "INCOMING CALL", s, e, 0.05, (0, 0, 0.15), "#ffd28a")
            panel_text("IncomingName_" + sh["id"], "DAVE", s, e, 0.12, (0, 0, -0.03), "#ffffff")
        elif ins == "caller_dave":
            caller_insert(s, e, "_" + sh["id"])
        elif ins == "dispatch":
            phone_screen_text("Dispatch_" + sh["id"], "DISPATCH\nRENTAL VEHICLE CRASH\nOCCUPANTS LEFT SCENE", "rv_night", s, e, size=0.009, color="#ffd28a")
        elif ins == "missed_call":
            phone_screen_text("MissedCall_" + sh["id"], "1 MISSED CALL", "rv_night", s, e)
    for sh in EP["shots"]:
        ts = TSHOT[sh["id"]]; s, e = F(ts["start"]), F(ts["end"])
        if sh["camera"] == "door_slam" and "street" in SETS:
            door = SETS["street"]["door"]
            door.rotation_euler = (0, 0, -1.1); key(door, "rotation_euler", s)
            door.rotation_euler = (0, 0, 0); key(door, "rotation_euler", s + int(0.6 * FPS))
        if sh["camera"] == "car_away" and "street" in SETS:
            car = SETS["street"]["car"]
            car.location = Vector(SET_ORIGIN["street"]) + Vector((0, -2.0, 0)); key(car, "location", s)
            car.location = Vector(SET_ORIGIN["street"]) + Vector((0, 22.0, 0)); key(car, "location", e)

# ------------------------------------------------------------------ audio

def add_sound(name, path, channel, frame):
    se = bpy.context.scene.sequence_editor or bpy.context.scene.sequence_editor_create()
    strips = se.strips if hasattr(se, "strips") else se.sequences
    return strips.new_sound(name, path, channel=channel, frame_start=frame)

def build_audio(rng_start, rng_end):
    song = EP["song"]["file"]
    used = []
    for mu in EP["music"]:
        at = F(TSHOT[mu["at_shot"]]["start"] + mu.get("offset", 0))
        song_in, song_out = mu["song_in"], mu["song_out"]
        start = at - int(round(song_in * FPS))
        strip = add_sound(mu["id"], song, 1, start)
        length = strip.frame_final_duration
        try:
            strip.frame_offset_start = int(round(song_in * FPS))
            end_at = at + int(round((song_out - song_in) * FPS))
            if mu.get("hard_out_at_shot"):
                end_at = min(end_at, F(TSHOT[mu["hard_out_at_shot"]]["start"]))
            strip.frame_offset_end = max(0, (start + length) - end_at)
        except Exception as ex:
            say("STUDIO_WARN trim", mu["id"], ex)
            end_at = at + int(round((song_out - song_in) * FPS))
        full = 0.85
        strip.volume = 0.0; strip.keyframe_insert("volume", frame=at)
        strip.volume = full; strip.keyframe_insert("volume", frame=at + max(1, int(mu.get("fade_in", 0) * FPS)))
        if mu.get("duck_from"):
            df = F(TSHOT[mu["duck_from"]]["start"])
            strip.volume = full; strip.keyframe_insert("volume", frame=df - 6)
            strip.volume = float(mu.get("duck_level", 0.22)); strip.keyframe_insert("volume", frame=df)
            if mu.get("unduck_at_shot"):
                uf = F(TSHOT[mu["unduck_at_shot"]]["start"])
                strip.keyframe_insert("volume", frame=uf)
                strip.volume = full; strip.keyframe_insert("volume", frame=uf + 18)
        if mu.get("fade_out"):
            strip.keyframe_insert("volume", frame=end_at - int(mu["fade_out"] * FPS))
            strip.volume = 0.0; strip.keyframe_insert("volume", frame=end_at)
        used.append({"id": mu["id"], "song_in": song_in, "song_out": song_out, "timeline_frame": at, "end_frame": end_at, "note": mu.get("note")})
    # dialogue: a captured take's audio wins over scratch for that actor
    takes = TAKES.get("actors", {})
    covered = set()
    for actor_id, sel in takes.items():
        if sel.get("audio"):
            covered.add(actor_id)
            add_sound("Take_" + actor_id, os.path.join(PROD, sel["audio"]), 6 if actor_id == "matthew" else 7, F(sel.get("audio_timeline_start", 0)))
    for lid, lt in TL["lines"].items():
        if lt["speaker"] in covered or not lt.get("audio"):
            continue
        st = add_sound("Line_" + lid, os.path.join(PROD, "audio", "scratch", lt["audio"]), 3 if lt["speaker"] == "matthew" else 4, F(lt["start"]))
        if LINES[lid].get("call"):
            st.volume = 0.9
    # effects and room tone
    sfx_dir = os.path.join(PROD, "audio", "sfx")
    for sh in EP["shots"]:
        for fx in sh.get("sfx", []):
            add_sound("SFX_%s_%s" % (sh["id"], fx["name"]), os.path.join(sfx_dir, SFX["files"][fx["name"]]["file"]), 5, F(TSHOT[sh["id"]]["start"] + fx["at"]))
    tone = [s["id"] for s in EP["shots"] if s.get("room_tone")] if DATA else ["s16", "s23", "s26", "s27", "s33"]
    for sid in tone:
        add_sound("RoomTone_" + sid, os.path.join(sfx_dir, "room_tone.wav"), 8, F(TSHOT[sid]["start"]))
    return used

# ------------------------------------------------------------------ main

def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    sc = bpy.context.scene
    sc.name = "GET IT BACK"
    sc.render.fps = FPS
    w = bpy.data.worlds.new("World"); sc.world = w
    try:
        w.use_nodes = True
        bg = next(n for n in w.node_tree.nodes if n.type == "BACKGROUND")
        bg.inputs["Color"].default_value = lin("#0c1018") + (1,); bg.inputs["Strength"].default_value = 0.35
    except Exception:
        pass
    say("STUDIO_PROGRESS 1 8 sets")
    if DATA:
        need = {s["set"].replace("lot_empty", "lot") for s in EP["shots"]}
        need.add("floor6")
        for name in ("floor6", "rv", "rv_night", "street", "jail", "lot", "porch", "sickfilet", "rehab"):
            if name in need:
                SET_BUILDERS[name]()
    else:
        build_floor6(); build_rv("rv", False); build_rv("rv_night", True); build_street(); build_jail(); build_lot(); build_porch()
    CURRENT["coll"] = None; CURRENT["origin"] = Vector((0, 0, 0))

    # which actor appears in which set, and for which frames
    ranges = {}
    for sh in EP["shots"]:
        ts = TSHOT[sh["id"]]
        for a in sh.get("actors", []):
            setn = sh["set"].replace("lot_empty", "lot")
            ranges.setdefault((a, setn), []).append((int(round(ts["start"] * FPS)), int(round(ts["end"] * FPS))))
    say("STUDIO_PROGRESS 2 8 actors")
    inst_index = {}
    for (a, setn), rs in ranges.items():
        CURRENT["coll"] = collection("ACTORS_" + setn)
        pos, yaw = SETS[setn]["actors"][a]
        front = SETS[setn].get("front", Vector((0, -1, 0)))
        local_y = Vector((-math.sin(yaw), math.cos(yaw), 0))
        side_sign = -1 if local_y.dot(front) < 0 else 1
        inst = build_actor(a, setn, pos, yaw, phone_side=side_sign)
        inst["phone_side"] = side_sign
        inst_index[(a, setn)] = inst
    CURRENT["coll"] = None
    say("STUDIO_PROGRESS 3 8 performance")
    for (a, setn), inst in inst_index.items():
        apply_performance(inst, ranges[(a, setn)])
        breathe(inst, ranges[(a, setn)])
    # directed business: phone poses, look-away, exits, the empty seat
    for sh in EP["shots"]:
        ts = TSHOT[sh["id"]]; s, e = F(ts["start"]), F(ts["end"])
        setn = sh["set"].replace("lot_empty", "lot")
        for a, pose in (sh.get("pose") or {}).items():
            inst = inst_index.get((a, setn))
            if not inst:
                continue
            r = inst["root"]
            r["phone"] = 0.0; key(r, '["phone"]', max(1, s - 1))
            r["phone"] = 1.0; key(r, '["phone"]', s + (8 if pose == "jail_phone" else 0))
            key(r, '["phone"]', e)
            r["phone"] = 0.0; key(r, '["phone"]', e + 1)
        if sh.get("look_away"):
            r = inst_index[(sh["look_away"], setn)]["root"]
            line = TL["lines"][sh["line"]]
            r["lookAway"] = 0.0; key(r, '["lookAway"]', F(line["end"]))
            r["lookAway"] = 0.9; key(r, '["lookAway"]', F(line["end"]) + 10)
            key(r, '["lookAway"]', F(TSHOT["s09"]["end"]))
        if sh.get("exit"):
            inst = inst_index[(sh["exit"], setn)]; r = inst["root"]
            p0 = r.location.copy()
            key(r, "location", s)
            r.location = p0 + Vector((1.0, -0.6, 0)); key(r, "location", s + 18)
            r.location = Vector(SET_ORIGIN["rv"]) + Vector((3.4, -1.2, 0)); key(r, "location", e)
        if sh.get("leaving"):
            for a in ("matthew", "yaya", "alex"):
                r = inst_index[(a, "lot")]["root"]
                p0 = r.location.copy(); key(r, "location", s)
                r.location = p0 + Vector((-4.5, -3.0, 0)); key(r, "location", e)
                r.rotation_euler = (0, 0, r.rotation_euler.z); key(r, "rotation_euler", s)
                r.rotation_euler = (0, 0, -2.4); key(r, "rotation_euler", s + 8)
    if not DATA:
        # Matthew turns from the paused archive to the live call (s35 -> s36)
        rm = inst_index[("matthew", "floor6")]["root"]
        s35 = F(TSHOT["s35"]["start"])
        rm["lookAway"] = 0.0; key(rm, '["lookAway"]', s35)
        rm["lookAway"] = -0.5; key(rm, '["lookAway"]', s35 + 8)
        rm["lookAway"] = 0.0; key(rm, '["lookAway"]', F(TSHOT["s36"]["start"]) + 4)
    reactions = apply_reactions(inst_index) if DATA else []

    say("STUDIO_PROGRESS 4 8 cameras")
    cams = {}
    for sh in EP["shots"]:
        cams[sh["id"]] = camera_for(sh, inst_index)
    for sh in EP["shots"]:
        if sh.get("line"):
            lt = TL["lines"][sh["line"]]
            caption(cams[sh["id"]], LINES[sh["line"]]["text"], F(lt["start"]), F(lt["end"]) + 3)
    if DATA:
        build_inserts_data(inst_index)
    else:
        build_inserts(inst_index)
    say("STUDIO_PROGRESS 5 8 sound")
    if RANGE == "proof":
        a, b = TL["proof"]["from"], TL["proof"]["to"]
    else:
        a, b = 0, TL["duration"]
    music = build_audio(a, b)
    sc.frame_start, sc.frame_end = F(a), F(b) - 1
    sc.frame_set(sc.frame_start)
    first = next(s for s in EP["shots"] if TSHOT[s["id"]]["start"] >= a - 1e-6)
    sc.camera = cams[first["id"]]
    r = sc.render
    r.engine = "BLENDER_EEVEE"
    w, h = (720, 1280) if QUALITY == "final" else (360, 640)
    r.resolution_x, r.resolution_y, r.resolution_percentage = w, h, 100
    try:
        sc.eevee.taa_render_samples = 16 if QUALITY == "final" else 6
    except Exception:
        pass
    try:
        sc.view_settings.view_transform = "AgX"; sc.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    r.use_sequencer = False
    # provenance on the scene itself
    sc["episode"] = EP.get("id", "get-it-back")
    sc["production_dir"] = PROD
    sc["placeholder_sets"] = json.dumps(SETS.get("_placeholders", []))
    sc["takes"] = json.dumps(TAKES.get("actors", {}))
    sc["range"] = RANGE
    sc["rigs"] = "studio-provisional/face-1 (UNAPPROVED placeholder rigs)"
    sc["floor6"] = os.path.basename(FLOOR6_GLB)
    sc["music"] = json.dumps(music)
    say("STUDIO_PROGRESS 6 8 saving")
    blend = os.path.join(PROD, "blend", BLEND_NAME)
    os.makedirs(os.path.dirname(blend), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=blend, compress=True)
    return blend, music, inst_index

def render(name):
    sc = bpy.context.scene
    r = sc.render
    try:
        r.image_settings.media_type = "VIDEO"
    except Exception:
        pass
    r.image_settings.file_format = "FFMPEG"
    r.ffmpeg.format = "MPEG4"; r.ffmpeg.codec = "H264"
    try:
        r.ffmpeg.constant_rate_factor = "HIGH"
    except Exception:
        pass
    r.ffmpeg.audio_codec = "AAC"; r.ffmpeg.audio_bitrate = 192; r.ffmpeg.audio_mixrate = 48000; r.ffmpeg.audio_channels = "STEREO"
    # Blender 5.x writes a silent AAC track when sequencer post-processing is off. The sequencer holds only sound
    # strips, so turning it on adds the mix and leaves the camera picture as it is (checked on 5.3: -91 dB -> -11 dB,
    # identical frames). Refuse if a picture strip ever appears, since that would replace the cameras.
    se = sc.sequence_editor
    strips = list(se.strips_all if hasattr(se, "strips_all") else se.sequences_all) if se else []
    picture = [s.name for s in strips if s.type != "SOUND" and not s.mute]
    if picture:
        raise RuntimeError("sequencer has picture strips %s; mute them or render per shot" % picture[:5])
    r.use_sequencer = True
    out = os.path.join(PROD, "renders", name)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    r.filepath = out
    r.use_file_extension = False
    total = sc.frame_end - sc.frame_start + 1
    def tick(s, *rest):
        n = s.frame_current - s.frame_start + 1
        if n % 12 == 0 or n == total:
            say("STUDIO_PROGRESS %d %d frame" % (n, total))
    bpy.app.handlers.render_post.append(tick)
    bpy.ops.render.render(animation=True)
    return out

def stills():
    """One frame per shot in range, for framing review."""
    sc = bpy.context.scene
    r = sc.render
    r.resolution_percentage = 50
    r.image_settings.file_format = "PNG"
    out = os.path.join(PROD, "stills")
    os.makedirs(out, exist_ok=True)
    for sh in EP["shots"]:
        ts = TSHOT[sh["id"]]
        if F(ts["start"]) < sc.frame_start or F(ts["start"]) > sc.frame_end:
            continue
        mid = (F(ts["start"]) + F(ts["end"])) // 2
        if sh.get("line"):
            lt = TL["lines"][sh["line"]]
            mid = (F(lt["start"]) + F(lt["end"])) // 2
        sc.frame_set(mid)
        sc.camera = bpy.data.objects["Cam_" + sh["id"]]
        r.filepath = os.path.join(out, sh["id"] + ".png")
        bpy.ops.render.render(write_still=True)
        say("STUDIO_STILL", sh["id"])
    r.resolution_percentage = 100

try:
    blend, music, inst = build()
    say("STUDIO_BLEND", blend)
    if "--stills" in argv:
        stills()
    if SHOT_RENDER:
        import studio_shots
        ids = "all" if SHOT_RENDER == "all" else [x for x in SHOT_RENDER.split(",") if x]
        if SHOT_RENDER != "none":
            studio_shots.render_shots(PROD, ids, QUALITY)
        out = studio_shots.assemble(PROD, opt("--out", "%s_%s.mp4" % (EP.get("id", "episode"), QUALITY)), QUALITY)
        say("STUDIO_VIDEO", out)
    elif DO_RENDER:
        out = render(opt("--out", "get-it-back_%s.mp4" % RANGE))
        say("STUDIO_VIDEO", out)
except Exception as ex:
    traceback.print_exc()
    say("STUDIO_ERROR", str(ex).replace("\n", " ")[:400])
    raise
