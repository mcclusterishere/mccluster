"""Build EU_HQ_PRIM3_MV_Sets_v1.blend: the HQ v2 interior set staged for the PRIM3 album's music videos.

Owner, 2026-11-29 (PRIM3 "Cyber Security Specialist", the whole album): every video gets its scenes as environments
in the HQ and the Bridgeport city map; the building, its interiors and its hardware (cameras, Wi-Fi points, plumbing
and more) carry the story; anything missing gets made; every piece of equipment gets a refinement pass for technical
accuracy and photoreal shading.

The source set is opened READ-ONLY and the result is saved to a NEW file (the v2 contract: never write an existing
.blend or the canonical GLBs). Steps:

  1. prop masters     PRIM3_Prop_Masters (excluded, like KIT_Assets): the 15 missing props, eu_prim3_props.py
  2. services layer   SVC_Building_Services: equity-uprise-building-services-core-v2.glb (921 meshes, all 14 system
                      families incl. domestic water, sanitary/vent, storm, fire protection) with real installed finishes
  3. code heights     wall devices moved to code mounting heights (NFPA 72 strobes, ADA 308 readers and room units)
  4. PBR refinement   every DEV_/KIT_/SVC-/SHELL_/floor material, eu_pbr_refine.py
  5. prop placement   props dropped onto real surfaces (ray cast), scene-tagged
  6. scene cameras    one camera per HQ scene of docs/music/prim3/prim3-music-video-scenes.v1.json, per-track
                      collections MV01..MV13 under PRIM3_MV_Sets

Run (Blender 4.2 LTS, or the bpy 4.2.0 module):
  blender -b --factory-startup --python build_prim3_mv_sets.py -- --repo <repo> [--out <new .blend>]
NOT FOR CONSTRUCTION.
"""
import argparse
import hashlib
import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))

import eu_pbr_refine as PBR  # noqa: E402
import eu_prim3_props as P  # noqa: E402

FT = 0.3048
MM = 0.001
FFE = {"B1": -13.5, 1: 0.0, 2: 13.5, 3: 27.0, 4: 40.5, 5: 54.0, 6: 67.5, 7: 81.0}
ROT_FIX = Matrix.Rotation(math.radians(-90), 4, "X")   # glTF (stored Z-up) -> Blender Z-up, as the v2 builder
VERSION = "eu-hq-prim3-mv-sets-1"


def argv():
    a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=str(HERE.parents[5]))
    ap.add_argument("--src", default=None)
    ap.add_argument("--out", default=None)
    return ap.parse_args(a)


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def coll(name, parent):
    c = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if c.name not in [x.name for x in parent.children]:
        parent.children.link(c)
    return c


def layer_coll(c, lc=None):
    lc = lc or bpy.context.view_layer.layer_collection
    if lc.collection == c:
        return lc
    for ch in lc.children:
        r = layer_coll(c, ch)
        if r:
            return r
    return None


# ------------------------------------------------------------------ 1. prop masters
def build_prop_masters(register):
    P.pmats()
    kit = bpy.data.collections["KIT_Assets"]
    root = coll("PRIM3_Prop_Masters", kit)
    out, info = {}, {}
    for key, (fn, mount, tol) in P.RECIPES.items():
        b, env = fn()
        me = b.finish("PRIM3_" + key)
        lo = [min(v.co[i] for v in me.vertices) for i in range(3)]
        hi = [max(v.co[i] for v in me.vertices) for i in range(3)]
        meas = [round((hi[i] - lo[i]) / MM, 1) for i in range(3)]
        reg = register["props"][key]
        want = reg["envelope_mm_wdh"]
        rtol = reg.get("tolerance_mm", 2.0)
        for i in range(3):
            if want[i] is not None:
                assert abs(meas[i] - want[i]) <= rtol, (key, "axis", i, meas, want)
        ob = bpy.data.objects.new("PRIM3_" + key, me)
        c = bpy.data.collections.new("PRIM3_" + key)
        root.children.link(c)
        c.objects.link(ob)
        ob["eu_prop_key"] = key
        ob["eu_prop_class"] = reg["class"]
        ob["eu_envelope_mm_wdh"] = meas
        ob["eu_envelope_basis"] = reg["basis"]
        ob["eu_mount"] = mount
        ob["eu_fidelity"] = ("Set prop: original procedural geometry at the class envelope in "
                             "prim3-mv-prop-register-v1.json; no logo or lettering; screens dark (graphics pass); "
                             "non-functional. NOT FOR CONSTRUCTION.")
        c["eu_prop_master"] = key
        out[key] = c
        info[key] = {"measured_mm_wdh": meas, "register_mm_wdh": want, "basis": reg["basis"], "mount": mount,
                     "faces": len(me.polygons)}
    lc = layer_coll(kit)
    if lc:
        lc.exclude = True
    return out, info


# ------------------------------------------------------------------ 2. services layer
# The services GLB's Step 7 representative floor devices (panel, data rack, receptacles, floor boxes, detectors,
# strobes, reader, intercom, cameras) stand where the v2 set already has the registered vendor device. They go to a
# hidden, excluded collection (kept, not deleted). Pipes, ducts, conduit, trays, valves, diffusers, extinguishers,
# restroom wet-wall connections and every B1 source stay in the set.
SUPERSEDED_KINDS = {"PANEL", "DATA", "RECEPTACLE", "FLOOR", "DETECTOR", "STROBE", "ACCESS", "INTERCOM", "CAMERA"}
KEEP_KIND_PREFIX = {"DATA-DROP", "ACCESS-PANEL"}
def import_services(repo):
    path = repo / "docs/design/equity-uprise-building/production/generated/equity-uprise-building-services-core-v2.glb"
    root = bpy.data.collections["EU_HQ_Interiors_v2"]
    svc = coll("SVC_Building_Services", root)
    before = set(bpy.data.objects)
    bpy.context.view_layer.active_layer_collection = layer_coll(svc)
    bpy.ops.import_scene.gltf(filepath=str(path))
    new = [o for o in bpy.data.objects if o not in before]
    done = set()
    for o in new:
        if o.parent is None and o.type == "MESH" and o.matrix_world == Matrix.Identity(4):
            if o.data.name not in done:
                o.data.transform(ROT_FIX)
                done.add(o.data.name)
        elif o.parent is None:
            o.matrix_world = ROT_FIX @ o.matrix_world
    by_sys, superseded = {}, []
    sup_c = coll("SVC_Superseded_by_vendor_electronics", bpy.data.collections["_SOURCE_REFERENCE_readonly"])
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        tag = o.name.split("::")[0]
        level = tag.split("-")[1] if tag.startswith("SVC-") and len(tag.split("-")) > 2 else "BUILDING"
        kind = o.name.split("::")[2] if o.name.count("::") >= 2 else ""
        if (tag.endswith("-DEVICE") and level != "B1" and kind.split("-")[0] in SUPERSEDED_KINDS
                and not any(kind.startswith(k) for k in KEEP_KIND_PREFIX) and not kind.startswith("TRAY")) or (
                tag == "SVC-B1-SOURCE" and "::DATA-STRUCTURED::RACK-" in o.name):   # solid blocks inside the B1 racks
            sup_c.objects.link(o)                # kept, hidden: the v2 set's vendor device already stands here
            superseded.append(o.name)
            continue
        sub = coll(f"SVC_{level}", svc)
        sub.objects.link(o)
        o["eu_source_glb"] = path.name
        o["eu_simulation"] = "schematic services coordination; NOT FOR CONSTRUCTION"
        if o.type == "MESH":
            for m in o.data.materials:
                if m:
                    by_sys[m.name] = by_sys.get(m.name, 0) + 1
    finished = {}
    for m in bpy.data.materials:
        if m.name.startswith("SVC-"):
            fam = PBR.finish_service_material(m)
            if fam:
                finished[m.name] = fam
    return {"glb": path.name, "sha256": sha(path), "objects": len(new), "in_set": len(new) - len(superseded),
            "superseded_by_vendor_electronics": superseded, "meshes_by_material": by_sys, "finished_materials": finished}


# ------------------------------------------------------------------ 3. code mounting heights
# (device key, target centre AFF ft, rule). Only wall-mounted devices whose v2 registry height breaks the rule move;
# the registry itself is the canonical electronics authority and keeps its values: these are recorded as proposed
# registry corrections in the build report.
CODE_HEIGHTS = [
    ("system-sensor-l-series-sps-wall", 7.5,
     "NFPA 72 (2019) 18.5.5.1: wall-mounted visible appliance, entire lens 80-96 in AFF; 90 in centre"),
    ("hid-signo-40", 3.5,
     "ADA 2010 308.2.1: operable parts at or below 48 in AFF; 42 in centreline (common access-control practice)"),
    ("siemens-qmx3-p74", 3.833,
     "ADA 2010 308.2.1: room operator unit with display and keys is an operable part; 46 in centre"),
]


def code_heights():
    log = []
    boxes = {o.name: wbox(o) for o in bpy.data.objects
             if o.instance_type == "COLLECTION" and o.instance_collection and o.instance_collection.name.startswith("DEV_")}
    for o in bpy.data.objects:
        ic = o.instance_collection
        if o.instance_type != "COLLECTION" or not ic or not ic.name.startswith("DEV_"):
            continue
        key = ic.name[4:]
        for k, target, rule in CODE_HEIGHTS:
            if key != k:
                continue
            f = None
            for c in o.users_collection:
                if c.name[:3] in ("F01", "F02", "F03", "F04", "F05", "F06", "F07"):
                    f = int(c.name[2])
            if f is None and o.name.startswith("F0"):
                f = int(o.name[2])
            if f is None:
                continue
            z0 = o.matrix_world.translation.z / FT - FFE[f]
            if abs(z0 - target) < 0.01:
                continue
            o.location.z += (target - z0) * FT
            bpy.context.view_layer.update()
            slide = slide_clear(o, boxes)
            o["eu_code_height"] = json.dumps({"from_aff_ft": round(z0, 3), "to_aff_ft": target, "rule": rule,
                                              "slid_along_wall_ft": slide})
            log.append({"object": o.name, "device": o.get("eu_device_id", ""), "key": key, "floor": f,
                        "from_aff_ft": round(z0, 3), "to_aff_ft": target, "slid_along_wall_ft": slide, "rule": rule})
            boxes[o.name] = wbox(o)
    return log


def wbox(o):
    pts = []
    if o.instance_type == "COLLECTION" and o.instance_collection:
        for m in o.instance_collection.all_objects:
            if m.type == "MESH":
                pts += [o.matrix_world @ m.matrix_world @ Vector(c) for c in m.bound_box]
    elif o.type == "MESH":
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    if not pts:
        return None
    return (Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)]))


def _ov(a, b, eps=0.005 * FT):
    return all(a[0][i] + eps < b[1][i] and b[0][i] + eps < a[1][i] for i in range(3))


def slide_clear(o, boxes):
    """If the moved device now clashes with another device, slide it along its wall (its local X) by the smallest
    step, up to 3 ft each way, that clears every device. Returns the slide in feet (0.0 when none was needed)."""
    me = wbox(o)
    if not any(n != o.name and b and _ov(me, b) for n, b in boxes.items()):
        return 0.0
    ax = o.matrix_world.to_3x3() @ Vector((1, 0, 0))
    ax.z = 0
    ax.normalize()
    base = o.location.copy()
    for k in range(1, 37):
        for sgn in (1, -1):
            o.location = base + ax * (sgn * k * 0.083333 * FT)
            bpy.context.view_layer.update()
            me = wbox(o)
            if not any(n != o.name and b and _ov(me, b) for n, b in boxes.items()):
                return round(sgn * k * 0.083333, 3)
    o.location = base
    bpy.context.view_layer.update()
    return None


# ------------------------------------------------------------------ 4. PBR refinement
SKIP = ("Halo", "PRIM2", "WORLD_", "SRC_", "Foliage", "Soil", "LEDStrip", "LampShadeLit", "ScreenOn", "Paper",
        "BookSpines", "Coats")


def refine():
    out = {}
    for m in bpy.data.materials:
        if any(s in m.name for s in SKIP):
            continue
        if not any(m.name.startswith(px) for px in ("DEV_", "KIT_", "SVC-", "SHELL_", "F0")):
            continue
        fam = PBR.refine_material(m)
        if fam:
            out[fam] = out.get(fam, 0) + 1
    return out


# ------------------------------------------------------------------ 5. prop placement
# (prop key, floor, x ft, y ft, yaw deg (0 = front toward -Y/south), surface: "drop" (ray cast down from drop_aff)
#  or an AFF ft for wall props (centre), drop_aff, scenes, note)
PLACEMENTS = [
    ("prop-sdr-halfduplex-6ghz", "B1", 34.0, 44.2, 0, "drop", 5.0, ["MV01", "MV13"], "lab table, red-team kit"),
    ("prop-sma-whip-antenna", "B1", 34.0, 44.85, 0, "drop", 5.0, ["MV01"], "upright on the SDR's antenna port side"),
    ("prop-wifi-audit-appliance", "B1", 37.6, 43.6, 15, "drop", 5.0, ["MV01", "MV12"], "lab table"),
    ("prop-rf-shield-enclosure", "B1", 40.0, 45.0, -10, "drop", 5.0, ["MV01"], "lab table, lid closed"),
    ("prop-usb-keystroke-injector", "B1", 32.2, 43.5, 30, "drop", 5.0, ["MV06"], "lab table, confiscated"),
    ("prop-smartphone", "B1", 31.0, 43.0, 70, "drop", 5.0, ["MV12"], "lab table"),
    ("prop-nas-5bay-desktop", "B1", 39.0, 26.6, 180, "drop", 4.6, ["MV11"], "telecom rack 1 shelf, front north"),
    ("prop-hdd-35-open", "B1", 38.7, 26.4, 200, "drop", 3.6, ["MV10"], "telecom rack 1 lower shelf"),
    ("prop-cable-teaching-board", "B1", 44.5, 33.65, 0, 4.5, None, ["MV13"], "telecom room north wall"),
    ("prop-smart-meter-form2s", "B1", 4.3, 31.65, 180, "drop_wall", 5.0, ["MV09"], "on the firmware bench, upright"),
    ("prop-a19-smart-bulb", "B1", 8.2, 31.7, 0, "drop", 5.0, ["MV09"], "firmware bench"),
    ("prop-smartwatch", "B1", 10.0, 31.7, 25, "drop", 5.0, ["MV09"], "firmware bench"),
    ("prop-hdd-35-open", "B1", 11.8, 31.6, 80, "drop", 5.0, ["MV11"], "firmware bench, pulled RAID 6 drive"),
    ("prop-hdd-35-open", "B1", 12.4, 31.2, 95, "drop", 5.0, ["MV11"], "firmware bench, second pulled drive"),
    ("prop-rfid-research-tool", 1, 37.6, 45.6, 10, "drop", 6.0, ["MV06"], "reception counter"),
    ("prop-smartphone", 1, 34.5, 45.4, -20, "drop", 6.0, ["MV01", "MV10"], "reception counter, visitor's phone"),
    ("prop-smartphone", 2, 35.0, 38.0, 35, "drop", 5.0, ["MV01", "MV04"], "forum table"),
    ("prop-smartwatch", 2, 36.6, 38.3, -15, "drop", 5.0, ["MV01"], "forum table"),
    ("prop-sub250-quadcopter", 3, 45.0, 47.0, 20, "drop", 6.0, ["MV04"], "Aya's antistatic mat"),
    ("prop-smartphone", 6, 34.2, 40.4, 10, "drop", 5.0, ["MV06"], "command table, MFA prompt"),
]
# exterior / city staging (not inside the 72 ft plate): absolute feet in the HQ frame
EXTERIOR = [
    ("prop-sub250-quadcopter", 30.0, -7.0, 27.0 + 7.5, 160, ["MV04"], "hovering outside the F3 south glass"),
    ("prop-phone-repair-kiosk", 110.0, 36.0, 0.0, 0, ["MV12"], "CITY STAGING: HQ Waterfront kiosk (place in the city runtime)"),
    ("prop-smartphone", 110.0, 35.6, 1067 / 304.8 + 0.0131, 30, ["MV12"], "CITY STAGING: on the kiosk's service mat"),
    ("prop-usb-keystroke-injector", 120.0, 36.0, 0.0, 40, ["MV06"], "CITY STAGING: dropped in the garage"),
    ("prop-smart-meter-form2s", 130.0, 36.0, 5.0, 0, ["MV09"], "CITY STAGING: Northside house side wall"),
    ("prop-a19-smart-bulb", 132.0, 36.0, 0.0, 0, ["MV09"], "CITY STAGING: porch light"),
]


def ray_down(x, y, z_from, ignore=()):
    dg = bpy.context.evaluated_depsgraph_get()
    o = Vector((x * FT, y * FT, z_from * FT))
    hit, loc, nrm, idx, ob, mtx = bpy.context.scene.ray_cast(dg, o, Vector((0, 0, -1)), distance=12 * FT)
    while hit and ob and ob.name in ignore:
        o = loc - Vector((0, 0, 0.0005))
        hit, loc, nrm, idx, ob, mtx = bpy.context.scene.ray_cast(dg, o, Vector((0, 0, -1)), distance=12 * FT)
    return (loc.z / FT, ob.name if ob else None) if hit else (None, None)


def place_props(masters, minfo):
    sets = bpy.data.collections["PRIM3_MV_Sets"]
    props_c = coll("PRIM3_MV_Props_in_building", sets)
    ext_c = coll("PRIM3_MV_Exterior_and_City_Staging", sets)
    placed, n = [], {}
    for key, f, x, y, yaw, surf, drop_aff, scenes, note in PLACEMENTS:
        n[key] = n.get(key, 0) + 1
        name = f"PRIM3_{key}_{f}_{n[key]:02d}"
        inst = bpy.data.objects.new(name, None)
        inst.instance_type = "COLLECTION"
        inst.instance_collection = masters[key]
        props_c.objects.link(inst)
        rec = {"object": name, "prop": key, "floor": f, "x_ft": x, "y_ft": y, "yaw_deg": yaw, "scenes": scenes, "note": note}
        if surf in ("drop", "drop_wall"):
            zt, hit = ray_down(x, y, FFE[f] + drop_aff)
            assert zt is not None and zt > FFE[f] + 1.0, (name, "no support surface", zt, hit)
            z = zt * FT
            if surf == "drop_wall":                      # wall-mount origin is the back centre: lift by half height
                z += minfo[key]["measured_mm_wdh"][2] * MM / 2
            rec.update({"support": hit, "support_aff_ft": round(zt - FFE[f], 3)})
        else:
            z = (FFE[f] + surf) * FT
            rec.update({"support": "wall", "centre_aff_ft": surf})
        inst.matrix_world = Matrix.Translation((x * FT, y * FT, z)) @ Matrix.Rotation(math.radians(yaw), 4, "Z")
        for k_, v_ in (("eu_prop_key", key), ("eu_scenes", ",".join(scenes)), ("eu_note", note)):
            inst[k_] = v_
        placed.append(rec)
    for key, x, y, z_ft, yaw, scenes, note in EXTERIOR:
        n[key] = n.get(key, 0) + 1
        name = f"PRIM3_{key}_EXT_{n[key]:02d}"
        inst = bpy.data.objects.new(name, None)
        inst.instance_type = "COLLECTION"
        inst.instance_collection = masters[key]
        ext_c.objects.link(inst)
        zz = z_ft
        if minfo[key]["mount"] == "wall":
            zz = z_ft
        inst.matrix_world = Matrix.Translation((x * FT, y * FT, zz * FT)) @ Matrix.Rotation(math.radians(yaw), 4, "Z")
        inst["eu_prop_key"] = key
        inst["eu_scenes"] = ",".join(scenes)
        inst["eu_note"] = note
        placed.append({"object": name, "prop": key, "floor": "exterior", "x_ft": x, "y_ft": y, "z_ft": z_ft,
                       "yaw_deg": yaw, "scenes": scenes, "note": note})
    return placed


# ------------------------------------------------------------------ 5b. B1 MDF racks
def open_racks(masters):
    """The canonical B1 model draws its four telecom racks as solid blocks (8 vertices each), which would hide every
    shelf and anything on it. In this set only, each block is moved to a hidden, excluded collection (kept, not
    deleted) and an open four-post frame of the same footprint stands in its place; the B1 shelves stay."""
    sup = coll("B1_Superseded_rack_blocks", bpy.data.collections["_SOURCE_REFERENCE_readonly"])
    out_c = coll("PRIM3_MV_B1_open_racks", bpy.data.collections["PRIM3_MV_Sets"])
    out = []
    for i in range(4):
        o = bpy.data.objects.get(f"B1-TELECOM-RACKS-01::{i}::frame")
        if not o:
            continue
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
        cx = (min(p.x for p in pts) + max(p.x for p in pts)) / 2
        cy = (min(p.y for p in pts) + max(p.y for p in pts)) / 2
        z0 = min(p.z for p in pts)
        for c in list(o.users_collection):
            c.objects.unlink(o)
        sup.objects.link(o)
        inst = bpy.data.objects.new(f"PRIM3_B1-TELECOM-RACK-{i}_open_frame", None)
        inst.instance_type = "COLLECTION"
        inst.instance_collection = masters["prop-open-rack-frame-b1"]
        inst.matrix_world = Matrix.Translation((cx, cy, z0))
        inst["eu_replaces"] = o.name
        out_c.objects.link(inst)
        out.append({"replaces": o.name, "centre_ft": [round(cx / FT, 3), round(cy / FT, 3)], "base_ft": round(z0 / FT, 3)})
    return out


# ------------------------------------------------------------------ 5c. B1 practical lighting
# The canonical B1 model draws its fixtures as meshes only (no light emitters), so B1 renders black. The set gets
# real emitters at those fixtures plus 2 x 4 ft room panels (the same 110 W, 2 x 4 ft area lights the v2 floors use)
# at 9.8 ft AFF, below the B1 room walls' 10.5 ft tops, over each room a PRIM3 scene uses.
B1_ROOM_PANELS = [("lab", 29, 45), ("lab", 41, 45), ("lab", 35, 50), ("telecom", 38, 30), ("telecom", 45, 30),
                  ("workshop", 8, 35), ("workshop", 8, 44), ("ops", 28, 57), ("ops", 40, 57), ("mech", 10, 15),
                  ("mech", 22, 15)]


def b1_lights():
    c = coll("PRIM3_MV_B1_practicals", bpy.data.collections["PRIM3_MV_Sets"])
    n = 0
    for o in list(bpy.data.collections["B1_CrewHub_existing_unchanged"].objects):
        if not o.name.startswith("B1-LIGHTS-GENERAL-01::"):
            continue
        pts = [o.matrix_world @ Vector(v) for v in o.bound_box]
        ld = bpy.data.lights.new(f"PRIM3_B1_fixture_{n:02d}", "AREA")
        ld.shape = "RECTANGLE"
        ld.size, ld.size_y = 4 * FT, 0.4 * FT
        ld.energy = 140.0
        ld.color = (1.0, 0.93, 0.85)
        lo = bpy.data.objects.new(ld.name, ld)
        lo.location = ((min(p.x for p in pts) + max(p.x for p in pts)) / 2, (min(p.y for p in pts) + max(p.y for p in pts)) / 2,
                       min(p.z for p in pts) - 0.01)
        c.objects.link(lo)
        n += 1
    for i, (room, x, y) in enumerate(B1_ROOM_PANELS):
        ld = bpy.data.lights.new(f"PRIM3_B1_{room}_panel_{i:02d}", "AREA")
        ld.shape = "RECTANGLE"
        ld.size, ld.size_y = 4 * FT, 2 * FT
        ld.energy = 110.0
        ld.color = (1.0, 0.9, 0.78)
        lo = bpy.data.objects.new(ld.name, ld)
        lo.location = (x * FT, y * FT, (FFE["B1"] + 9.8) * FT)
        c.objects.link(lo)
    return {"fixture_emitters": n, "room_panels": len(B1_ROOM_PANELS)}


# ------------------------------------------------------------------ 6. scene cameras
def look_at(cam, pos, tgt):
    d = Vector(tgt) - Vector(pos)
    cam.matrix_world = Matrix.Translation(pos) @ d.to_track_quat("-Z", "Y").to_matrix().to_4x4()


def scene_cameras(plan):
    root = bpy.data.collections["PRIM3_MV_Sets"]
    out = []
    for t in plan["tracks"]:
        tc = coll(f"MV{t['n']:02d}_{t['slug']}", root)
        tc["eu_track"] = t["title"]
        for s in t["scenes"]:
            if "camera" not in s:
                continue
            c = s["camera"]
            cd = bpy.data.cameras.new(f"CAM_{s['id']}")
            cd.lens = c["lens_mm"]
            cd.sensor_width = 36.0
            cd.clip_start = 0.02
            cd.clip_end = 300.0
            co = bpy.data.objects.new(f"CAM_{s['id']}", cd)
            tc.objects.link(co)
            pos = Vector(c["pos_ft"]) * FT
            tgt = Vector(c["target_ft"]) * FT
            look_at(co, pos, tgt)
            co["eu_scene"] = s["id"]
            co["eu_cue"] = s["cue"]
            co["eu_time_s"] = s["t"]
            co["eu_location"] = s["location"]
            co["eu_action"] = s["action"]
            out.append({"camera": co.name, "scene": s["id"], "floor": s["floor"], "lens_mm": c["lens_mm"]})
    return out


def main():
    a = argv()
    repo = Path(a.repo).resolve()
    src = Path(a.src) if a.src else HERE.parent / "EU_HQ_Interiors_v2.blend"
    out = Path(a.out) if a.out else HERE / "EU_HQ_PRIM3_MV_Sets_v1.blend"
    assert out.resolve() != src.resolve(), "refusing to overwrite the source set"
    src_sha = sha(src)
    bpy.ops.wm.open_mainfile(filepath=str(src))
    register = json.loads((HERE / "prim3-mv-prop-register-v1.json").read_text())
    plan_p = repo / "docs/music/prim3/prim3-music-video-scenes.v1.json"
    plan = json.loads(plan_p.read_text())

    masters, minfo = build_prop_masters(register)
    svc = import_services(repo)
    heights = code_heights()
    bpy.context.view_layer.update()
    fams = refine()
    coll("PRIM3_MV_Sets", bpy.data.collections["EU_HQ_Interiors_v2"])
    racks = open_racks(masters)
    b1l = b1_lights()
    placed = place_props(masters, minfo)
    cams = scene_cameras(plan)

    sc = bpy.context.scene
    sc["eu_prim3_mv_build"] = VERSION
    report = {
        "build_id": VERSION, "blender": bpy.app.version_string,
        "source_blend": {"file": src.name, "sha256": src_sha},
        "scene_plan": {"file": str(plan_p.relative_to(repo)), "sha256": sha(plan_p)},
        "prop_register": {"file": "prim3-mv-prop-register-v1.json", "sha256": sha(HERE / "prim3-mv-prop-register-v1.json")},
        "props": minfo, "b1_open_racks": racks, "b1_practical_lights": b1l, "placements": placed, "services": svc, "code_heights": heights,
        "pbr_refinement": {"version": PBR.VERSION, "materials_by_family": fams}, "scene_cameras": cams,
        "not_for_construction": True,
    }
    bpy.context.preferences.filepaths.save_version = 0      # no .blend1 backup next to the deliverable
    bpy.ops.wm.save_as_mainfile(filepath=str(out), compress=True)
    (HERE / "EU_HQ_PRIM3_MV_Sets_v1-build-report.json").write_text(json.dumps(report, indent=1) + "\n")
    print(f"saved {out.name}: {len(minfo)} prop masters, {len(placed)} placements, {svc['objects']} service objects, "
          f"{len(heights)} code-height moves, {sum(fams.values())} materials refined, {len(cams)} scene cameras")


main()
