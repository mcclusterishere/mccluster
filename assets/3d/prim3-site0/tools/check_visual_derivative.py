#!/usr/bin/env python3
"""Check a visual derivative of the Site 0 master against v04, using only the standard library.

    python3 assets/3d/prim3-site0/tools/check_visual_derivative.py \
        [visual/PRIM3_Site0_Master_Facility_v04_visual01.glb] [--write-manifest]

The derivative passes only if, against PRIM3_Site0_Master_Facility_v04.glb:
  * the master still matches its manifest (SHA-256 and byte length);
  * every node name is present, in the same order, with the same parent;
  * every node's translation, rotation and scale are equal (1e-6);
  * every mesh node's set of vertex positions is equal (1e-5) to the master's;
  * the forbidden PRIME spur nodes are absent;
  * every primitive has NORMAL, TEXCOORD_0 and TANGENT and a material, and every
    image is embedded (no external URIs that could go missing).
It exits non-zero naming each failure. --write-manifest records the result beside the GLB.
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
MASTER = HERE / "PRIM3_Site0_Master_Facility_v04.glb"
MANIFEST = HERE / "PRIM3_Site0_Master_Facility_v04_manifest.json"
DEFAULT = HERE / "visual" / "PRIM3_Site0_Master_Facility_v04_visual01.glb"
FORBIDDEN = ["L3_PRIME_ELEVATED_DEPARTURE_SPUR"] + [f"L3_PRIME_SPUR_SUPPORT_{i:02d}" for i in range(6)]


def read_glb(path):
    d = path.read_bytes()
    magic, ver, _ = struct.unpack("<III", d[:12])
    assert magic == 0x46546C67 and ver == 2, f"{path} is not a glTF 2 binary"
    off, js, binc = 12, None, b""
    while off < len(d):
        (clen,) = struct.unpack("<I", d[off:off + 4])
        tag = d[off + 4:off + 8]
        body = d[off + 8:off + 8 + clen]
        if tag == b"JSON":
            js = json.loads(body)
        elif tag[:3] == b"BIN":
            binc = body
        off += 8 + clen
    return js, binc


def accessor(js, binc, i):
    a = js["accessors"][i]
    bv = js["bufferViews"][a["bufferView"]]
    comps = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
    fmt = {5126: "f", 5125: "I", 5123: "H", 5121: "B"}[a["componentType"]]
    size = struct.calcsize(fmt) * comps
    stride = bv.get("byteStride", size)
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    return [struct.unpack_from("<" + fmt * comps, binc, base + k * stride) for k in range(a["count"])]


def nodes(js):
    parent = {}
    for i, n in enumerate(js["nodes"]):
        for c in n.get("children", []):
            parent[c] = js["nodes"][i]["name"]
    return [(n["name"], parent.get(i, ""), n) for i, n in enumerate(js["nodes"])]


def trs(n):
    return (n.get("translation", [0, 0, 0]), n.get("rotation", [0, 0, 0, 1]), n.get("scale", [1, 1, 1]))


def positions(js, binc, n):
    if "mesh" not in n:
        return set()
    out = set()
    for p in js["meshes"][n["mesh"]]["primitives"]:
        for v in accessor(js, binc, p["attributes"]["POSITION"]):
            out.add(tuple(round(x, 5) + 0.0 for x in v))
    return out


def main(argv):
    target = next((Path(a) for a in argv if a.endswith(".glb")), DEFAULT)
    fails = []
    manifest = json.loads(MANIFEST.read_text())
    raw = MASTER.read_bytes()
    if hashlib.sha256(raw).hexdigest() != manifest["sha256"] or len(raw) != manifest["bytes"]:
        fails.append("v04 master no longer matches its manifest")
    mj, mb = read_glb(MASTER)
    vj, vb = read_glb(target)
    mn, vn = nodes(mj), nodes(vj)
    if [n for n, _, _ in mn] != [n for n, _, _ in vn]:
        fails.append(f"node names/order differ: master {len(mn)} nodes, derivative {len(vn)}")
    vmap = {name: (par, n) for name, par, n in vn}
    moved, reshaped = [], []
    for name, par, n in mn:
        if name not in vmap:
            continue
        vpar, v = vmap[name]
        if vpar != par:
            moved.append(f"{name} (parent {par} -> {vpar})")
        for a, b in zip(trs(n), trs(v)):
            if any(abs(x - y) > 1e-6 for x, y in zip(a, b)):
                moved.append(name)
                break
        if positions(mj, mb, n) != positions(vj, vb, v):
            reshaped.append(name)
    if moved:
        fails.append(f"transforms or parents changed: {moved}")
    if reshaped:
        fails.append(f"vertex positions changed: {reshaped}")
    present = [f for f in FORBIDDEN if f in vmap]
    if present:
        fails.append(f"forbidden nodes present: {present}")
    missing_attr = []
    for m in vj.get("meshes", []):
        for p in m["primitives"]:
            need = {"NORMAL", "TEXCOORD_0", "TANGENT"} - set(p["attributes"])
            if need or "material" not in p:
                missing_attr.append(f"{m.get('name')}: {sorted(need)}{'' if 'material' in p else ' no material'}")
    if missing_attr:
        fails.append(f"primitives without render data: {missing_attr[:8]}")
    external = [im.get("uri") for im in vj.get("images", []) if "uri" in im]
    if external:
        fails.append(f"images not embedded: {external}")
    mats = sorted(m.get("name", "") for m in vj.get("materials", []))
    tris = 0
    for m in vj.get("meshes", []):
        for p in m["primitives"]:
            a = vj["accessors"][p["indices"]] if "indices" in p else vj["accessors"][p["attributes"]["POSITION"]]
            tris += a["count"] // 3
    data = target.read_bytes()
    report = {
        "schema": "prim3.site0.visual-derivative.v1",
        "asset": target.name,
        "derived_from": MASTER.name,
        "derived_from_sha256": manifest["sha256"],
        "status": "VISUAL_DERIVATIVE_NOT_CANONICAL",
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "nodes": len(vn),
        "triangles": tris,
        "materials": mats,
        "images_embedded": len(vj.get("images", [])),
        "checks": {
            "names_order_parents": not any("node names" in f or "parent" in f for f in fails),
            "transforms_equal": not moved,
            "vertex_positions_equal": not reshaped,
            "forbidden_absent": not present,
            "render_attributes": not missing_attr,
            "images_embedded": not external,
        },
        "texture_credits": "Poly Haven (CC0): concrete_floor_worn_001, concrete_wall_006, asphalt_02, corrugated_iron_02, metal_grate_rusty; see assets/3d/prim3-tactics/CREDITS.md. Hazard stripes are generated in code.",
        "produced_by": "PRIM3/desktop/tools/export_site0_visual.gd (Godot 4.4.1)",
    }
    if "--write-manifest" in argv:
        target.with_name(target.stem + "_manifest.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    for f in fails:
        print("FAIL:", f, file=sys.stderr)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
