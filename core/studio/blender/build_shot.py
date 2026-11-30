"""Build and render one McCluster Studio shot in Blender, headless.

    blender -b --factory-startup -noaudio --python-exit-code 1 \
        -P build_shot.py -- --spec shot.json [--save shot.blend]

The spec is written by core/src/studio/pipeline.mjs. Everything is made from
primitives with emission-only toon materials, so a shot renders fast on a
laptop iGPU (Eevee) or on CPU (Cycles, a few samples, no bounces) with the same
look. No add-ons, downloads or network access.
"""
import json
import math
import os
import random
import sys

import bpy
from mathutils import Vector

# ---------------------------------------------------------------- helpers ---


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"spec": None, "save": None}
    i = 0
    while i < len(argv):
        if argv[i] in ("--spec", "--save") and i + 1 < len(argv):
            out[argv[i][2:]] = argv[i + 1]
            i += 2
        else:
            i += 1
    if not out["spec"]:
        raise SystemExit("--spec is required")
    return out


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_rgb(value, scale=1.0):
    value = value.lstrip("#")
    rgb = [int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(min(1.0, srgb_to_linear(c) * scale) for c in rgb)


def clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.cameras, bpy.data.lights, bpy.data.images):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def new_material(name):
    mat = bpy.data.materials.new(name)
    try:
        mat.use_nodes = True  # always on (and deprecated) in Blender 5
    except Exception:
        pass
    nodes = mat.node_tree.nodes
    for node in list(nodes):
        nodes.remove(node)
    return mat


MATERIALS = {}


def toon(rgb_hex, look, light, scale=1.0):
    """Two-tone cel shading from emission only: no lights, no noise."""
    key = (rgb_hex, look, scale)
    if key in MATERIALS:
        return MATERIALS[key]
    mat = new_material("toon_" + rgb_hex.lstrip("#") + "_" + str(scale))
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    out = nodes.new("ShaderNodeOutputMaterial")
    emit = nodes.new("ShaderNodeEmission")
    emit.inputs["Strength"].default_value = 1.0
    color = hex_rgb(rgb_hex, scale)
    if look == "flat":
        emit.inputs["Color"].default_value = (*color, 1.0)
    else:
        geo = nodes.new("ShaderNodeNewGeometry")
        dot = nodes.new("ShaderNodeVectorMath")
        dot.operation = "DOT_PRODUCT"
        dot.inputs[1].default_value = Vector(light).normalized()
        half = nodes.new("ShaderNodeMath")
        half.operation = "MULTIPLY_ADD"
        half.inputs[1].default_value = 0.5
        half.inputs[2].default_value = 0.5
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.interpolation = "CONSTANT"
        ramp.color_ramp.elements[0].position = 0.0
        ramp.color_ramp.elements[0].color = (0.58, 0.58, 0.62, 1.0)
        ramp.color_ramp.elements[1].position = 0.42
        ramp.color_ramp.elements[1].color = (0.86, 0.86, 0.88, 1.0)
        top = ramp.color_ramp.elements.new(0.78)
        top.color = (1.0, 1.0, 1.0, 1.0)
        tint = nodes.new("ShaderNodeVectorMath")
        tint.operation = "MULTIPLY"
        tint.inputs[1].default_value = color
        links.new(geo.outputs["Normal"], dot.inputs[0])
        links.new(dot.outputs["Value"], half.inputs[0])
        links.new(half.outputs["Value"], ramp.inputs["Fac"])
        links.new(ramp.outputs["Color"], tint.inputs[0])
        links.new(tint.outputs["Vector"], emit.inputs["Color"])
    links.new(emit.outputs["Emission"], out.inputs["Surface"])
    MATERIALS[key] = mat
    return mat


def outline_material():
    if "outline" in MATERIALS:
        return MATERIALS["outline"]
    mat = new_material("outline")
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    out = nodes.new("ShaderNodeOutputMaterial")
    geo = nodes.new("ShaderNodeNewGeometry")
    black = nodes.new("ShaderNodeEmission")
    black.inputs["Color"].default_value = (0.02, 0.02, 0.025, 1.0)
    clear = nodes.new("ShaderNodeBsdfTransparent")
    mix = nodes.new("ShaderNodeMixShader")
    # Inverted hull: faces turned toward the camera are see-through, the far
    # side shows as a dark rim around the shape.
    links.new(geo.outputs["Backfacing"], mix.inputs["Fac"])
    links.new(black.outputs["Emission"], mix.inputs[1])
    links.new(clear.outputs["BSDF"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])
    try:
        mat.use_backface_culling = True
    except Exception:
        pass
    MATERIALS["outline"] = mat
    return mat


def add_outline(obj, thickness):
    obj.data.materials.append(outline_material())
    mod = obj.modifiers.new("outline", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = 1.0
    mod.use_flip_normals = True
    mod.material_offset = len(obj.data.materials) - 1
    mod.use_rim = False


def finish(obj, mat, smooth=True, outline=0.0, parent=None):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    if smooth and hasattr(obj.data, "polygons"):
        for poly in obj.data.polygons:
            poly.use_smooth = True
    if outline > 0:
        add_outline(obj, outline)
    if parent is not None:
        obj.parent = parent
    return obj


def sphere(name, loc, radius, scale=(1, 1, 1), segments=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=max(8, segments // 2), radius=radius, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = scale
    return obj


def box(name, loc, size):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size
    return obj


def cylinder(name, loc, radius, depth, vertices=24):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=loc)
    obj = bpy.context.active_object
    obj.name = name
    return obj


def plane(name, loc, size, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_plane_add(size=1, location=loc, rotation=rotation)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (size[0], size[1], 1)
    return obj


def empty(name, loc):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.location = loc
    return obj


def ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------- set ---


def build_set(spec, look, light, outline):
    s = spec["set"]
    preset = s["preset"]
    line = 0.03 if outline else 0.0
    floor = plane("floor", (0, 2, 0), (30, 30))
    finish(floor, toon(s["floor"], "flat", light), smooth=False)
    world = bpy.context.scene.world or bpy.data.worlds.new("World")
    bpy.context.scene.world = world
    try:
        world.use_nodes = True
    except Exception:
        pass
    bg = world.node_tree.nodes.get("Background")
    if bg is not None:
        bg.inputs[0].default_value = (*hex_rgb(s["sky"]), 1.0)
        bg.inputs[1].default_value = 1.0

    if preset == "room":
        back = plane("wall_back", (0, 3.2, 2.5), (14, 5), rotation=(math.radians(90), 0, 0))
        finish(back, toon(s["wall"], "flat", light), smooth=False)
        side = plane("wall_side", (-5.5, 0.5, 2.5), (10, 5), rotation=(math.radians(90), 0, math.radians(90)))
        finish(side, toon(s["wall"], "flat", light, 0.82), smooth=False)
        window = plane("window", (1.8, 3.14, 2.2), (2.2, 1.4), rotation=(math.radians(90), 0, 0))
        finish(window, toon(s["sky"], "flat", light), smooth=False)
        frame = box("window_frame", (1.8, 3.185, 2.2), (2.4, 0.03, 1.6))
        finish(frame, toon("#f4f1ea", "flat", light), smooth=False)
        rug = cylinder("rug", (0, 0.4, 0.005), 2.4, 0.01, 48)
        rug.scale = (1.3, 0.7, 1)
        finish(rug, toon(s["accent"], "flat", light, 0.9), smooth=False)
        couch = box("couch", (-2.6, 2.4, 0.45), (2.4, 0.9, 0.9))
        finish(couch, toon(s["accent"], look, light), smooth=False, outline=line)
        lamp_pole = cylinder("lamp_pole", (3.6, 2.5, 0.9), 0.04, 1.8)
        finish(lamp_pole, toon("#333333", look, light), outline=line)
        shade = cylinder("lamp_shade", (3.6, 2.5, 1.85), 0.3, 0.4)
        finish(shade, toon("#f2cc8f", "flat", light), outline=line)
        pot = cylinder("plant_pot", (-4.3, 1.6, 0.3), 0.3, 0.6)
        finish(pot, toon("#bc6c25", look, light), outline=line)
        leaves = sphere("plant", (-4.3, 1.6, 1.05), 0.55, (1, 1, 1.25), 16)
        finish(leaves, toon("#4f772d", look, light), outline=line)
    elif preset == "street":
        walk = plane("sidewalk", (0, 2.6, 0.01), (30, 1.6))
        finish(walk, toon("#b8b8b0", "flat", light), smooth=False)
        rnd = random.Random(7)
        x = -14.0
        i = 0
        while x < 14:
            w = rnd.uniform(3.0, 5.0)
            h = rnd.uniform(4.5, 9.0)
            shade = 0.75 + 0.25 * (i % 3) / 2
            b = box("building_%d" % i, (x + w / 2, 5.2, h / 2), (w - 0.15, 3.5, h))
            finish(b, toon(s["wall"], look, light, shade), smooth=False, outline=line)
            for row in range(int(h // 1.6)):
                for col in range(int(w // 1.3)):
                    win = plane("win_%d_%d_%d" % (i, row, col), (x + 0.75 + col * 1.3, 3.43, 1.4 + row * 1.6), (0.6, 0.8),
                                rotation=(math.radians(90), 0, 0))
                    finish(win, toon(s["sky"], "flat", light, 0.85), smooth=False)
            x += w
            i += 1
        for px in (-6, 0, 6):
            pole = cylinder("post_%d" % px, (px, 2.2, 1.6), 0.06, 3.2)
            finish(pole, toon("#2b2d42", look, light), outline=line)
            head = sphere("post_light_%d" % px, (px, 2.2, 3.25), 0.18, (1, 1, 1), 12)
            finish(head, toon("#ffe8a3", "flat", light))
    elif preset == "stage":
        for i in range(-12, 13):
            fold = cylinder("curtain_%d" % i, (i * 0.5, 3.4, 3.0), 0.3, 6.0, 12)
            finish(fold, toon(s["accent"], look, light), outline=0)
        spot = cylinder("spot", (0, 0.3, 0.006), 2.6, 0.01, 48)
        finish(spot, toon(s["floor"], "flat", light, 1.6), smooth=False)
        edge = box("stage_edge", (0, -2.6, -0.2), (14, 0.2, 0.4))
        finish(edge, toon("#222222", "flat", light), smooth=False)
    # "void" keeps only the floor and the sky colour.


# -------------------------------------------------------------- characters ---


def face_angle(src, dst):
    dx, dy = dst[0] - src[0], dst[1] - src[1]
    if abs(dx) < 1e-6 and abs(dy) < 1e-6:
        return 0.0
    return math.atan2(dx, -dy)


def build_character(member, look, light, outline, floor="#5c4b3b"):
    h = member["height"]
    x, y = member["mark"]
    root = empty("cast_" + member["id"], (x, y, 0))
    line = 0.012 * h if outline else 0.0
    body = sphere(member["id"] + "_body", (0, 0, 0.3 * h), 1.0, (0.17 * h, 0.15 * h, 0.3 * h))
    finish(body, toon(member["color"], look, light), outline=line, parent=root)
    for side in (-1, 1):
        arm = sphere(member["id"] + "_arm_%d" % side, (side * 0.19 * h, 0, 0.33 * h), 1.0, (0.045 * h, 0.045 * h, 0.16 * h), 16)
        arm.rotation_euler = (0, math.radians(-12 * side), 0)
        finish(arm, toon(member["color"], look, light, 0.9), outline=line, parent=root)
        foot = sphere(member["id"] + "_foot_%d" % side, (side * 0.07 * h, -0.03 * h, 0.025 * h), 1.0, (0.05 * h, 0.08 * h, 0.03 * h), 12)
        finish(foot, toon("#2b2d42", look, light), outline=line, parent=root)
    head_pivot = empty(member["id"] + "_neck", (0, 0, 0.6 * h))
    head_pivot.parent = root
    r = 0.12 * h
    head = sphere(member["id"] + "_head", (0, 0, 0.1 * h), r)
    finish(head, toon(member["skin"], look, light), outline=line, parent=head_pivot)
    eyes = []
    for side in (-1, 1):
        white = sphere(member["id"] + "_eye_%d" % side, (side * 0.045 * h, -0.86 * r, 0.12 * h), 0.03 * h, (1, 0.6, 1.1), 12)
        finish(white, toon("#ffffff", "flat", light), parent=head_pivot)
        pupil = sphere(member["id"] + "_pupil_%d" % side, (side * 0.045 * h, -0.9 * r - 0.012 * h, 0.12 * h), 0.016 * h, (1, 0.6, 1.1), 10)
        finish(pupil, toon("#1b1b1e", "flat", light), parent=head_pivot)
        eyes.extend([white, pupil])
    mouth = sphere(member["id"] + "_mouth", (0, -0.93 * r, 0.055 * h), 1.0, (0.035 * h, 0.012 * h, 0.006 * h), 12)
    finish(mouth, toon("#5a1e1e", "flat", light), parent=head_pivot)
    shadow = cylinder(member["id"] + "_shadow", (x, y, 0.014), 0.24 * h, 0.004, 32)
    shadow.scale = (1, 0.7, 1)
    finish(shadow, toon(floor, "flat", light, 0.45), smooth=False)
    shadow.parent = None
    shadow.hide_render = False
    return {"root": root, "neck": head_pivot, "mouth": mouth, "eyes": eyes, "height": h, "pos": (x, y)}


def animate_characters(chars, spec):
    frames = spec["frames"]
    fps = spec["fps"]
    speaking = spec.get("speaking", [])
    mouth = spec.get("mouth", {})
    rnd = random.Random(spec.get("seed", 1))
    ids = list(chars.keys())

    def speaker_at(f):
        for start, end, who in speaking:
            if start <= f <= end:
                return who
        return None

    # Over-the-shoulder shots turn the pair toward each other so the far
    # character faces the lens; other shots keep everyone mostly front-on.
    cam = spec.get("camera", {})
    pair = {cam.get("from"), cam.get("subject")} if cam.get("kind") == "over" else set()
    for idx, cid in enumerate(ids):
        c = chars[cid]
        root, neck, h = c["root"], c["neck"], c["height"]
        base_z = c["mouth"].scale.z
        # Mouth: open with the loudness of this character's own voice.
        track = {int(f): float(v) for f, v in mouth.get(cid, [])}
        for f in range(1, frames + 1):
            v = track.get(f - 1, 0.0)
            c["mouth"].scale.z = base_z * (1.0 + 4.5 * v)
            c["mouth"].keyframe_insert("scale", index=2, frame=f)
        # Idle breathing and a small bob, out of phase per character.
        phase = idx * 1.7
        for f in range(1, frames + 1, 3):
            t = (f / fps) * 2 * math.pi * 0.35 + phase
            root.location.z = 0.006 * h * math.sin(t)
            root.keyframe_insert("location", index=2, frame=f)
        # Turn toward whoever is talking; talkers turn a little toward listeners.
        others = [o for o in ids if o != cid]
        last_angle = None
        for f in list(range(1, frames + 1, 4)) + [frames]:
            who = speaker_at(f - 1)
            if cid in pair:
                other = (pair - {cid}).pop()
                angle = 0.8 * face_angle(c["pos"], chars[other]["pos"])
            elif who and who != cid and who in chars:
                target = chars[who]["pos"]
                angle = 0.35 * face_angle(c["pos"], target)
            elif who == cid and others:
                cx = sum(chars[o]["pos"][0] for o in others) / len(others)
                cy = sum(chars[o]["pos"][1] for o in others) / len(others)
                angle = 0.2 * face_angle(c["pos"], (cx, cy))
            else:
                angle = 0.0
            if last_angle is None or abs(angle - last_angle) > 1e-3 or f == frames:
                root.rotation_euler.z = angle
                root.keyframe_insert("rotation_euler", index=2, frame=f)
                last_angle = angle
            # A nod while talking.
            neck.rotation_euler.x = math.radians(5 * math.sin(f * 0.5 + phase)) if who == cid else 0.0
            neck.keyframe_insert("rotation_euler", index=0, frame=f)
        # Blinks every two to four seconds.
        f = rnd.randint(int(fps), int(3 * fps))
        for eye in c["eyes"]:
            eye.keyframe_insert("scale", index=2, frame=1)
        while f < frames:
            for eye in c["eyes"]:
                z = eye.scale.z
                eye.keyframe_insert("scale", index=2, frame=f)
                eye.scale.z = z * 0.08
                eye.keyframe_insert("scale", index=2, frame=f + 1)
                eye.scale.z = z
                eye.keyframe_insert("scale", index=2, frame=f + 3)
            f += rnd.randint(int(2 * fps), int(4 * fps))


# ------------------------------------------------------------------ camera ---


def head_point(c):
    return Vector((c["pos"][0], c["pos"][1], 0.72 * c["height"]))


def camera_setup(spec, chars):
    cam_data = bpy.data.cameras.new("cam")
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    target = empty("cam_target", (0, 0, 1))
    track = cam.constraints.new("TRACK_TO")
    track.target = target
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"

    pts = [Vector((c["pos"][0], c["pos"][1], 0)) for c in chars.values()] or [Vector((0, 0, 0))]
    center = sum(pts, Vector((0, 0, 0))) / len(pts)
    spread = max((p - center).length for p in pts) if len(pts) > 1 else 0.0
    tall = max((c["height"] for c in chars.values()), default=1.7)
    kind = spec["camera"]["kind"]
    lens = 35
    if kind == "wide":
        d = max(6.5, spread * 2.4 + 4.5)
        loc, look = center + Vector((0, -d, 1.6)), center + Vector((0, 0, 0.5 * tall))
    elif kind == "medium":
        d = max(3.8, spread * 1.8 + 2.6)
        loc, look, lens = center + Vector((0, -d, 1.45)), center + Vector((0, 0, 0.62 * tall)), 45
    elif kind == "close":
        c = chars[spec["camera"]["subject"]]
        hp = head_point(c)
        loc, look, lens = hp + Vector((0.45, -3.1, 0.05)), hp - Vector((0, 0, 0.12 * c["height"])), 60
    elif kind == "over":
        a, b = chars[spec["camera"]["from"]], chars[spec["camera"]["subject"]]
        pa, pb = head_point(a), head_point(b)
        back = (pa - pb)
        back.z = 0
        back = back.normalized() if back.length > 1e-6 else Vector((0, -1, 0))
        side = Vector((-back.y, back.x, 0))
        if side.y > 0:
            side = -side
        loc = pa + back * 1.9 + side * 0.75 + Vector((0, 0, 0.08 * a["height"]))
        look, lens = pb, 50
    elif kind == "low":
        d = max(4.0, spread * 1.8 + 3.0)
        loc, look, lens = center + Vector((0, -d, 0.35)), center + Vector((0, 0, 0.8 * tall)), 30
    else:  # top
        loc, look, lens = center + Vector((0, -3.2, 7.5)), center, 32
    cam_data.lens = lens
    cam_data.clip_end = 200
    return cam, target, Vector(loc), Vector(look)


def animate_camera(cam, target, loc, look, move, frames):
    start_loc, end_loc = loc.copy(), loc.copy()
    start_look, end_look = look.copy(), look.copy()
    toward = look - loc
    if move == "push_in":
        end_loc = loc + toward * 0.22
    elif move == "pull_out":
        start_loc = loc + toward * 0.22
    elif move in ("pan_left", "pan_right"):
        sideways = Vector((toward.y, -toward.x, 0)).normalized() * (1.0 if move == "pan_right" else -1.0)
        start_loc, end_loc = loc - sideways * 0.7, loc + sideways * 0.7
        start_look, end_look = look - sideways * 0.7, look + sideways * 0.7
    elif move == "orbit":
        start_loc = orbit(loc, look, -12)
        end_loc = orbit(loc, look, 12)
    steps = [1, frames] if move != "static" else [1]
    for f in steps:
        t = ease((f - 1) / max(1, frames - 1))
        cam.location = start_loc.lerp(end_loc, t)
        target.location = start_look.lerp(end_look, t)
        cam.keyframe_insert("location", frame=f)
        target.keyframe_insert("location", frame=f)
    if move != "static":
        for obj in (cam, target):
            action = obj.animation_data.action if obj.animation_data else None
            for fcurve in getattr(action, "fcurves", []) or []:
                for key in fcurve.keyframe_points:
                    key.interpolation = "BEZIER"
                    key.easing = "EASE_IN_OUT"


def orbit(loc, look, degrees):
    a = math.radians(degrees)
    v = loc - look
    x = v.x * math.cos(a) - v.y * math.sin(a)
    y = v.x * math.sin(a) + v.y * math.cos(a)
    return look + Vector((x, y, v.z))


# ------------------------------------------------------------------- still ---


def build_still(spec):
    still = spec["still"]
    img = bpy.data.images.load(still["image"])
    w, h = img.size
    aspect = (w / h) if h else 16 / 9
    mat = new_material("still")
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    out = nodes.new("ShaderNodeOutputMaterial")
    emit = nodes.new("ShaderNodeEmission")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = img
    links.new(tex.outputs["Color"], emit.inputs["Color"])
    links.new(emit.outputs["Emission"], out.inputs["Surface"])
    card = plane("still", (0, 0, 0), (aspect * 4.5, 4.5), rotation=(math.radians(90), 0, 0))
    finish(card, mat, smooth=False)
    world = bpy.context.scene.world or bpy.data.worlds.new("World")
    bpy.context.scene.world = world
    cam_data = bpy.data.cameras.new("cam")
    cam = bpy.data.objects.new("cam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    cam.rotation_euler = (math.radians(90), 0, 0)
    cam_data.lens = 50
    # Fill the frame, then push in by `depth` for a slow 2.5D move.
    tan_h = 18 / 50
    tan_v = tan_h * spec["size"][1] / spec["size"][0]
    far = min((aspect * 4.5 / 2) / tan_h, (4.5 / 2) / tan_v)
    near = far * (1 - 0.25 * still["depth"])
    frames = spec["frames"]
    for f, dist in ((1, far), (frames, near)):
        cam.location = (0, -dist, 0)
        cam.keyframe_insert("location", frame=f)


# ------------------------------------------------------------------ render ---


def configure_render(spec):
    scene = bpy.context.scene
    r = scene.render
    r.resolution_x, r.resolution_y = spec["size"]
    r.resolution_percentage = 100
    r.fps = spec["fps"]
    scene.frame_start, scene.frame_end = 1, spec["frames"]
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.image_settings.compression = 15
    r.filepath = os.path.join(spec["out"], "########")
    r.use_file_extension = True
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except Exception:
        pass
    engines = {item.identifier for item in r.bl_rna.properties["engine"].enum_items}
    if spec.get("engine") == "cycles" or not ({"BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"} & engines):
        r.engine = "CYCLES"
        scene.cycles.device = "CPU"
        scene.cycles.samples = int(spec.get("samples", 16))
        scene.cycles.use_denoising = False
        scene.cycles.max_bounces = 0
        scene.cycles.diffuse_bounces = 0
        scene.cycles.glossy_bounces = 0
        scene.cycles.transparent_max_bounces = 4
        scene.cycles.use_adaptive_sampling = True
        r.threads_mode = "AUTO"
    else:
        r.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engines else "BLENDER_EEVEE"
        eevee = scene.eevee
        for name, value in (("taa_render_samples", int(spec.get("samples", 8))), ("use_gtao", False),
                            ("use_bloom", False), ("use_ssr", False), ("use_shadows", False),
                            ("use_raytracing", False), ("use_volumetric_shadows", False)):
            if hasattr(eevee, name):
                try:
                    setattr(eevee, name, value)
                except Exception:
                    pass
    return r.engine


def main():
    opts = args()
    with open(opts["spec"], "r", encoding="utf-8") as handle:
        spec = json.load(handle)
    os.makedirs(spec["out"], exist_ok=True)
    clear_scene()
    engine = configure_render(spec)
    if spec.get("still"):
        build_still(spec)
    else:
        style = spec["style"]
        build_set(spec, style["look"], style["light"], style["outline"])
        chars = {}
        for member in spec["cast"]:
            chars[member["id"]] = build_character(member, style["look"], style["light"], style["outline"], spec["set"]["floor"])
        animate_characters(chars, spec)
        cam, target, loc, look = camera_setup(spec, chars)
        animate_camera(cam, target, loc, look, spec.get("move", "static"), spec["frames"])
    if opts["save"]:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(opts["save"]))
    print(json.dumps({"event": "shot_render_start", "engine": engine, "frames": spec["frames"]}), flush=True)
    bpy.ops.render.render(animation=True)
    print(json.dumps({"event": "shot_render_done", "engine": engine, "frames": spec["frames"]}), flush=True)


if __name__ == "__main__":
    main()
