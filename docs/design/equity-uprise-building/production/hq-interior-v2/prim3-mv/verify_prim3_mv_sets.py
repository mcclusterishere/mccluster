"""Fresh-process verification of EU_HQ_PRIM3_MV_Sets_v1.blend. Writes prim3-mv-verification.json.

  blender -b --factory-startup --python verify_prim3_mv_sets.py -- --repo <repo>
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
FT = 0.3048
MM = 0.001
FFE = {"B1": -13.5, 1: 0.0, 2: 13.5, 3: 27.0, 4: 40.5, 5: 54.0, 6: 67.5, 7: 81.0}

a = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--repo", default=str(HERE.parents[5]))
ap.add_argument("--blend", default=str(HERE / "EU_HQ_PRIM3_MV_Sets_v1.blend"))
args = ap.parse_args(a)
repo = Path(args.repo)

checks = []


def check(name, ok, detail=None):
    checks.append({"check": name, "pass": bool(ok), "detail": detail})


rep = json.loads((HERE / "EU_HQ_PRIM3_MV_Sets_v1-build-report.json").read_text())
reg = json.loads((HERE / "prim3-mv-prop-register-v1.json").read_text())
plan = json.loads((repo / "docs/music/prim3/prim3-music-video-scenes.v1.json").read_text())
src = HERE.parent / "EU_HQ_Interiors_v2.blend"
check("source v2 set unchanged since the build", hashlib.sha256(src.read_bytes()).hexdigest() == rep["source_blend"]["sha256"])
check("scene plan unchanged since the build",
      hashlib.sha256((repo / rep["scene_plan"]["file"]).read_bytes()).hexdigest() == rep["scene_plan"]["sha256"])

bpy.ops.wm.open_mainfile(filepath=args.blend)
sc = bpy.context.scene
check("reopens with the build id", sc.get("eu_prim3_mv_build") == rep["build_id"], sc.get("eu_prim3_mv_build"))

# props
for key, r in reg["props"].items():
    ob = bpy.data.objects.get("PRIM3_" + key)
    if not ob:
        check(f"prop master {key}", False, "missing")
        continue
    me = ob.data
    ext = [(max(v.co[i] for v in me.vertices) - min(v.co[i] for v in me.vertices)) / MM for i in range(3)]
    tol = r.get("tolerance_mm", 2.0)
    ok = all(w is None or abs(e - w) <= tol for e, w in zip(ext, r["envelope_mm_wdh"]))
    check(f"prop master {key} envelope", ok, [round(e, 1) for e in ext])
    lett = [m.name for m in me.materials if m and any(k in m.name.lower() for k in ("logo", "wordmark", "brand"))]
    check(f"prop master {key} carries no logo material", not lett, lett)
kit = bpy.context.view_layer.layer_collection.children.get("KIT_Assets")
check("prop masters stay out of the view layer (instanced only)", kit is None or kit.exclude)


def wbox(o):
    """World AABB of an object or a collection instance (feet)."""
    pts = []
    if o.instance_type == "COLLECTION" and o.instance_collection:
        for m in o.instance_collection.all_objects:
            if m.type == "MESH":
                pts += [o.matrix_world @ m.matrix_world @ Vector(c) for c in m.bound_box]
    elif o.type == "MESH":
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    if not pts:
        return None
    return ([min(p[i] for p in pts) / FT for i in range(3)], [max(p[i] for p in pts) / FT for i in range(3)])


def verts_inside(o, bb, shrink=0.01):
    lo = [v + shrink for v in bb[0]]
    hi = [v - shrink for v in bb[1]]
    parts = []
    if o.instance_type == "COLLECTION" and o.instance_collection:
        parts = [(o.matrix_world @ m.matrix_world, m) for m in o.instance_collection.all_objects if m.type == "MESH"]
    elif o.type == "MESH":
        parts = [(o.matrix_world, o)]
    for mw, m in parts:
        for v in m.data.vertices:
            p = (mw @ v.co) / FT
            if all(lo[i] < p[i] < hi[i] for i in range(3)):
                return True
    return False


def overlap(a, b, eps):
    return all(a[0][i] + eps < b[1][i] and b[0][i] + eps < a[1][i] for i in range(3))


# all visible boxes in the building (furniture, devices, shell) for the clash tests
root = bpy.data.collections["EU_HQ_Interiors_v2"]
boxes = {}
for o in root.all_objects:
    if (o.name.startswith("PRIM3_") and not o.name.endswith("_open_frame")) or o.name.startswith("SVC-") or o.type == "CAMERA":
        continue
    bb = wbox(o)
    if bb:
        boxes[o.name] = bb

# placements: sit on their support, clash with nothing else
for p in rep["placements"]:
    o = bpy.data.objects.get(p["object"])
    if not o:
        check(f"placement {p['object']}", False, "missing")
        continue
    bb = wbox(o)
    if p["floor"] == "exterior":
        inside = 0 <= p["x_ft"] <= 72 and 0 <= p["y_ft"] <= 72
        check(f"placement {p['object']} is outside the plate (staging)", not inside)
        continue
    if p.get("support_aff_ft") is not None:
        z_support = FFE[p["floor"]] + p["support_aff_ft"]
        check(f"placement {p['object']} rests on {p['support']}", abs(bb[0][2] - z_support) < 0.02,
              round(bb[0][2] - z_support, 4))
    ignore = ("zone", "slab", "rug", "ceiling", "_room_", "lighting")
    clash = []
    for n, b in boxes.items():
        if n == p.get("support") or any(k in n.lower() for k in ignore) or not overlap(bb, b, 0.01):
            continue
        if b[1][2] <= bb[0][2] + 0.05:      # the surface the prop rests on (a kit instance or the support itself)
            continue
        if verts_inside(bpy.data.objects[n], bb):   # AABBs overlap: does real geometry enter the prop's box?
            clash.append(n)
    check(f"placement {p['object']} clears other objects", not clash, clash[:6])

# code-height moves: inside rule, no clash with another device
moved = [o for o in bpy.data.objects if o.get("eu_code_height")]
check("code-height moves applied", len(moved) == len(rep["code_heights"]), len(moved))
dev_boxes = {o.name: wbox(o) for o in bpy.data.objects
             if o.instance_type == "COLLECTION" and o.instance_collection and o.instance_collection.name.startswith("DEV_")}
bad = []
for o in moved:
    bb = dev_boxes[o.name]
    for n, b in dev_boxes.items():
        if n != o.name and b and overlap(bb, b, 0.005) and verts_inside(bpy.data.objects[n], bb, 0.002):
            bad.append((o.name, n))
check("moved devices clash with no other device", not bad, bad[:8])
strobe = [json.loads(o["eu_code_height"]) for o in moved if "system-sensor" in o.instance_collection.name]
check("strobes: lens band inside 80-96 in AFF", all(80 <= s["to_aff_ft"] * 12 - 2.8 and s["to_aff_ft"] * 12 + 2.8 <= 96 for s in strobe),
      len(strobe))
readers = [o for o in moved if "hid-signo" in o.instance_collection.name]
tops = []
for o in readers:
    bb = dev_boxes[o.name]
    f = 1 if o.name.startswith("F01") else int(o.name[2])
    tops.append(round((bb[1][2] - FFE[f]) * 12, 2))
check("readers: top of operable face at or below 48 in AFF", all(t <= 48.0 for t in tops), tops)

# services
svc = bpy.data.collections.get("SVC_Building_Services")
n_svc = len(svc.all_objects) if svc else 0
check("services layer present (921 minus the superseded duplicates)", n_svc == rep["services"]["in_set"] and n_svc > 700, n_svc)
fams = {m.name: m.get("eu_service_finish") for m in bpy.data.materials if m.name.startswith("SVC-")}
check("every service system has its installed finish", fams and all(fams.values()), [k for k, v in fams.items() if not v])
lo = min(min((o.matrix_world @ Vector(c)).z for c in o.bound_box) for o in svc.all_objects if o.type == "MESH") / FT
hi = max(max((o.matrix_world @ Vector(c)).z for c in o.bound_box) for o in svc.all_objects if o.type == "MESH") / FT
check("services span B1 to the roof in the building frame", -14.0 <= lo <= -12.0 and 81 <= hi <= 95, [round(lo, 2), round(hi, 2)])

# materials
skip = ("Halo", "PRIM2", "WORLD_", "SRC_", "Foliage", "Soil", "LEDStrip", "LampShadeLit", "ScreenOn", "Paper", "BookSpines", "Coats")
unref = [m.name for m in bpy.data.materials if m.users and m.name.startswith(("DEV_", "SVC-")) and not m.get("eu_pbr_refine")
         and not any(s in m.name for s in skip)]
check("every device and service material is refined", not unref, unref[:10])
bev = sum(1 for m in bpy.data.materials if m.use_nodes and any(n.type == "BEVEL" for n in m.node_tree.nodes))
check("bevelled-edge shading on refined materials", bev >= 140, bev)

# cameras
cams = [o for o in bpy.data.objects if o.type == "CAMERA" and o.name.startswith("CAM_MV")]
want = sum(1 for t in plan["tracks"] for s in t["scenes"] if "camera" in s)
check("one camera per HQ scene", len(cams) == want, [len(cams), want])
dg = bpy.context.evaluated_depsgraph_get()
blocked = []
for c in cams:
    s = next(s for t in plan["tracks"] for s in t["scenes"] if s["id"] == c["eu_scene"])
    pos = Vector(s["camera"]["pos_ft"]) * FT
    tgt = Vector(s["camera"]["target_ft"]) * FT
    d = (tgt - pos)
    hit, loc, nrm, idx, ob, mtx = sc.ray_cast(dg, pos, d.normalized(), distance=d.length)
    subject = hit and ob and any(
        (a.startswith("svc:") and ob.name.startswith("SVC-") and a[8:] in ob.name) or
        (a.split(":", 1)[1] in ob.name) for a in s["assets"]) or (s["location"] == "RISER" and ob.name.startswith("SVC-"))
    if hit and (loc - pos).length < 0.6 * d.length and not subject:
        blocked.append((c.name, ob.name if ob else None, round((loc - pos).length / FT, 2), round(d.length / FT, 2)))
    f = s["floor"]
    inside = 0.5 <= s["camera"]["pos_ft"][0] <= 71.5 and 0.5 <= s["camera"]["pos_ft"][1] <= 71.5
    if not inside or not (0.5 <= s["camera"]["height_aff_ft"] <= 12.5):
        blocked.append((c.name, "outside the floor volume", s["camera"]["pos_ft"]))
check("scene cameras sit inside their floor and see their target", not blocked, blocked)

out = {"blend": Path(args.blend).name, "passed": sum(c["pass"] for c in checks), "total": len(checks), "checks": checks}
(HERE / "prim3-mv-verification.json").write_text(json.dumps(out, indent=1) + "\n")
print(f"{out['passed']}/{out['total']} checks pass")
for c in checks:
    if not c["pass"]:
        print("FAIL", c["check"], c["detail"])
