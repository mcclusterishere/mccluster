"""Equity Uprise HQ Interior v2 — high-fidelity flagship workstation masters (Blender 4.2+).

Owner, 2026-11-28: "upfit all the electronics in the place to be exact replicas inside and out of the lines of
machines they are supposed to be after. the flagships."

For each exact catalog ID (production/electronics/manufacturer-model-references-v1.json) this builds two single-mesh
masters, instanced in the set:
  DEV_<id>          closed, as installed
  DEV_<id>_CUTAWAY  same machine with its access panel off, showing the flagship configuration in
                    device-flagship-configs-v1.json (CPU/SoC, GPUs, memory, PSUs, cooling, storage, slots)

Frame: millimetres in the recipes, converted once to metres. Centred on XY, front toward -Y, support datum Z=0, the
catalog's exact W x D x H envelope (every recipe asserts it). The access panel is the -X side.

Honest limits, also written onto every instance:
- exterior envelope, visible-port inventory and design cues follow the sourced catalog; radii, vent pitch, seam and
  port positions are schematic visual details, not manufacturing dimensions;
- internal component counts and types follow cited sources; internal positions and unpublished part sizes are
  representative. This is not manufacturer CAD, a teardown or a validated digital twin;
- no logo, wordmark, product lettering, vendor mesh or product-image texture.
NOT FOR CONSTRUCTION.
"""
import json
import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector

MM = 0.001
HERE = Path(__file__).resolve().parent


def _hex(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c) + (1.0,)


def dmat(name, color, rough=0.5, metal=0.0, emit=None, emit_strength=0.0, coat=0.0, aniso=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = _hex(color)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    if aniso:
        p.inputs["Anisotropic"].default_value = aniso
    if emit:
        p.inputs["Emission Color"].default_value = _hex(emit)
        p.inputs["Emission Strength"].default_value = emit_strength
    m.diffuse_color = _hex(color)
    return m


MATS = {}


def mats():
    if MATS:
        return MATS
    MATS.update({
        "black_satin": dmat("DEV_BlackSatinPaint", "#151618", 0.42, 0.0, coat=0.15),
        "black_gloss": dmat("DEV_BlackGlossPanel", "#0C0C0E", 0.12, 0.0, coat=0.8),
        "graphite": dmat("DEV_GraphiteMetal", "#2A2C30", 0.38, 0.85),
        "silver": dmat("DEV_AnodizedSilver", "#C7C9CC", 0.32, 1.0, aniso=0.4),
        "silver_dark": dmat("DEV_SpaceGrey", "#7C7F84", 0.35, 1.0, aniso=0.3),
        "hole": dmat("DEV_PerforationShadow", "#050506", 0.9),
        "port": dmat("DEV_PortInsert", "#0A0A0B", 0.6),
        "port_metal": dmat("DEV_PortShell", "#B9BBBE", 0.3, 1.0),
        "port_blue": dmat("DEV_PortTongueUSB3", "#1E4FA8", 0.5),
        "rubber": dmat("DEV_RubberFoot", "#111111", 0.85),
        "red": dmat("DEV_AccentRed", "#B0161C", 0.4),
        "led_off": dmat("DEV_StatusLensUnlit", "#E8E8E6", 0.2),
        "pcb": dmat("DEV_PCB", "#16201B", 0.55),
        "pcb_blue": dmat("DEV_PCBBlue", "#1A2433", 0.55),
        "copper": dmat("DEV_Copper", "#B8734A", 0.25, 1.0),
        "alu_fin": dmat("DEV_AluminiumFins", "#B6B9BC", 0.4, 1.0),
        "fan": dmat("DEV_FanBlades", "#1A1A1C", 0.5),
        "fan_frame": dmat("DEV_FanFrame", "#222326", 0.5),
        "dimm": dmat("DEV_DIMMHeatspreader", "#2B2D31", 0.35, 0.7),
        "gpu_shroud": dmat("DEV_GPUShroud", "#1B1C1F", 0.35, 0.6),
        "gpu_trim": dmat("DEV_GPUTrim", "#9EA2A6", 0.3, 1.0),
        "psu": dmat("DEV_PSUHousing", "#18191B", 0.5, 0.4),
        "cable": dmat("DEV_SleevedCable", "#0E0E10", 0.7),
        "gold": dmat("DEV_ContactGold", "#C9A24A", 0.3, 1.0),
        "chip": dmat("DEV_ChipPackage", "#2E3034", 0.35, 0.2),
        "ihs": dmat("DEV_HeatSpreader", "#AEB2B6", 0.25, 1.0),
        "frame_black": dmat("DEV_InternalFrame", "#202124", 0.5, 0.6),
        "tile": dmat("DEV_FrameworkTile", "#1B1B1D", 0.45),
        "tape": dmat("DEV_BlackInsulationTape", "#0A0A0A", 0.8),
        "qsfp": dmat("DEV_QSFPCage", "#9C9FA3", 0.35, 1.0),
    })
    return MATS


class B:
    """bmesh accumulator in millimetres with per-face material index."""

    def __init__(self):
        self.bm = bmesh.new()
        self.mlist = []

    def _mi(self, key):
        m = mats()[key]
        if m not in self.mlist:
            self.mlist.append(m)
        return self.mlist.index(m)

    def _tag(self, verts, key):
        mi = self._mi(key)
        for f in {f for v in verts for f in v.link_faces}:
            f.material_index = mi

    def cyl(self, cx, cy, cz, length, r, key, axis="Z", seg=24, r2=None):
        res = bmesh.ops.create_cone(self.bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r * MM,
                                    radius2=(r if r2 is None else r2) * MM, depth=length * MM)
        vs = res["verts"]
        if axis == "X":
            bmesh.ops.rotate(self.bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "Y"), verts=vs)
        elif axis == "Y":
            bmesh.ops.rotate(self.bm, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"), verts=vs)
        bmesh.ops.translate(self.bm, vec=(cx * MM, cy * MM, cz * MM), verts=vs)
        self._tag(vs, key)

    def finish(self, name):
        me = bpy.data.meshes.new(name)
        bmesh.ops.remove_doubles(self.bm, verts=self.bm.verts, dist=1e-7)
        self.bm.to_mesh(me)
        self.bm.free()
        for m in self.mlist:
            me.materials.append(m)
        return me


# bevelled boxes need their own vertex set: build them in a scratch bmesh and merge
def rbox(b, x0, y0, z0, x1, y1, z1, key, r, seg=4):
    tmp = bmesh.new()
    res = bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.scale(tmp, vec=((x1 - x0) * MM, (y1 - y0) * MM, (z1 - z0) * MM), verts=res["verts"])
    if r > 0:
        lim = min(x1 - x0, y1 - y0, z1 - z0) * 0.49
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=min(r, lim) * MM, segments=seg, affect="EDGES",
                        profile=0.5, clamp_overlap=True)
    bmesh.ops.translate(tmp, vec=((x0 + x1) / 2 * MM, (y0 + y1) / 2 * MM, (z0 + z1) / 2 * MM), verts=tmp.verts)
    me = bpy.data.meshes.new("_tmp")
    tmp.to_mesh(me)
    tmp.free()
    mi = b._mi(key)
    off = len(b.bm.verts)
    b.bm.from_mesh(me)
    b.bm.verts.ensure_lookup_table()
    new = b.bm.verts[off:]
    for f in {f for v in new for f in v.link_faces}:
        f.material_index = mi
    bpy.data.meshes.remove(me)


def rrect_prism(b, W, D, z0, z1, r_plan, key, edge=2.0, seg=12):
    """Rounded-rectangle footprint extruded from z0 to z1 (mm), with a small bevel on the top/bottom edges."""
    tmp = bmesh.new()
    pts = []
    for cx, cy, a0 in ((W / 2 - r_plan, D / 2 - r_plan, 0), (-W / 2 + r_plan, D / 2 - r_plan, 90),
                       (-W / 2 + r_plan, -D / 2 + r_plan, 180), (W / 2 - r_plan, -D / 2 + r_plan, 270)):
        for k in range(seg + 1):
            a = math.radians(a0 + 90 * k / seg)
            pts.append((cx + r_plan * math.cos(a), cy + r_plan * math.sin(a)))
    vs = [tmp.verts.new((x * MM, y * MM, z0 * MM)) for x, y in pts]
    f = tmp.faces.new(vs)
    ext = bmesh.ops.extrude_face_region(tmp, geom=[f])
    top = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(tmp, vec=(0, 0, (z1 - z0) * MM), verts=top)
    bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
    if edge > 0:
        cap_edges = [e for e in tmp.edges if abs(e.verts[0].co.z - e.verts[1].co.z) < 1e-9]
        bmesh.ops.bevel(tmp, geom=cap_edges, offset=edge * MM, segments=4, affect="EDGES", profile=0.5, clamp_overlap=True)
    me = bpy.data.meshes.new("_tmp")
    tmp.to_mesh(me)
    tmp.free()
    mi = b._mi(key)
    off = len(b.bm.verts)
    b.bm.from_mesh(me)
    b.bm.verts.ensure_lookup_table()
    for fc in {fc for v in b.bm.verts[off:] for fc in v.link_faces}:
        fc.material_index = mi
        fc.smooth = True
    bpy.data.meshes.remove(me)


def plain(b, x0, y0, z0, x1, y1, z1, key):
    rbox(b, x0, y0, z0, x1, y1, z1, key, 0)


# ------------------------------------------------------------------ reusable detail
def perforation(b, face, u0, u1, v0, v1, pitch, hole, plane, key="hole", hexa=True, depth=0.6):
    """Dark perforation dots proud of a face. plane: 'Y-'/'Y+' (front/back, u=x, v=z), 'X-'/'X+' (sides, u=y, v=z),
    'Z+' (top, u=x, v=y). face = the coordinate of the surface."""
    n = 0
    row = 0
    v = v0 + hole
    while v <= v1 - hole:
        u = u0 + hole + (pitch / 2 if hexa and row % 2 else 0)
        while u <= u1 - hole:
            if plane[0] == "Y":
                s = -1 if plane[1] == "-" else 1
                plain(b, u - hole / 2, min(face, face + s * depth), v - hole / 2, u + hole / 2, max(face, face + s * depth), v + hole / 2, key)
            elif plane[0] == "X":
                s = -1 if plane[1] == "-" else 1
                plain(b, min(face, face + s * depth), u - hole / 2, v - hole / 2, max(face, face + s * depth), u + hole / 2, v + hole / 2, key)
            else:
                plain(b, u - hole / 2, v - hole / 2, face, u + hole / 2, v + hole / 2, face + depth, key)
            u += pitch
            n += 1
        v += pitch * (0.866 if hexa else 1.0)
        row += 1
    return n


def usb_a(b, x, y, z, front=True, plane="Y-", blue=True):
    s = -1 if plane.endswith("-") else 1
    if plane[0] == "Y":
        plain(b, x - 7, y - 1.5 * (s < 0) * 1, z - 3.2, x + 7, y + 1.5 * (s > 0), z + 3.2, "port_metal")
        plain(b, x - 6.2, y + s * 1.6 - 0.4, z - 2.4, x + 6.2, y + s * 1.6 + 0.4, z + 2.4, "port")
        plain(b, x - 5.4, y + s * 1.9 - 0.2, z - 0.2, x + 5.4, y + s * 1.9 + 0.2, z + 1.6, "port_blue" if blue else "port")
    else:
        plain(b, y - 1.5 * (s < 0), x - 7, z - 3.2, y + 1.5 * (s > 0), x + 7, z + 3.2, "port_metal")
        plain(b, y + s * 1.6 - 0.4, x - 6.2, z - 2.4, y + s * 1.6 + 0.4, x + 6.2, z + 2.4, "port")


def usb_c(b, x, y, z, plane="Y-"):
    s = -1 if plane.endswith("-") else 1
    rbox(b, x - 4.6, min(y, y + s * 1.2), z - 1.8, x + 4.6, max(y, y + s * 1.2), z + 1.8, "port_metal", 1.6, 3)
    plain(b, x - 3.8, min(y, y + s * 1.5), z - 1.1, x + 3.8, max(y, y + s * 1.5), z + 1.1, "port")


def audio(b, x, y, z, plane="Y-"):
    s = -1 if plane.endswith("-") else 1
    b.cyl(x, y + s * 0.6, z, 1.2, 3.2, "port_metal", axis="Y", seg=20)
    b.cyl(x, y + s * 1.0, z, 1.0, 1.8, "port", axis="Y", seg=16)


def rj45(b, x, y, z, plane="Y+"):
    s = -1 if plane.endswith("-") else 1
    plain(b, x - 8, min(y, y + s * 1.2), z - 6.8, x + 8, max(y, y + s * 1.2), z + 6.8, "port_metal")
    plain(b, x - 6.2, min(y, y + s * 1.5), z - 5.4, x + 6.2, max(y, y + s * 1.5), z + 4.0, "port")
    plain(b, x - 2.4, min(y, y + s * 1.5), z + 4.0, x + 2.4, max(y, y + s * 1.5), z + 5.4, "port")


def ac_inlet(b, x, y, z, c19=False):
    w, h = (26, 34) if c19 else (30, 24)
    plain(b, x - w / 2, y, z - h / 2, x + w / 2, y + 2.0, z + h / 2, "port")
    for i in range(3 if not c19 else 3):
        plain(b, x - 7 + i * 7 - 1, y + 2.0, z - 3, x - 7 + i * 7 + 1, y + 2.4, z + 3, "port_metal")


def power_button(b, x, y, z, r=6.0, plane="Y-"):
    s = -1 if plane.endswith("-") else 1
    b.cyl(x, y + s * 0.7, z, 1.4, r, "port_metal", axis="Y", seg=32)
    b.cyl(x, y + s * 1.3, z, 0.6, r * 0.25, "led_off", axis="Y", seg=16)


def feet(b, W, D, inset=30, h=12, r=14, key="rubber"):
    for x in (-W / 2 + inset, W / 2 - inset):
        for y in (-D / 2 + inset * 1.6, D / 2 - inset * 1.6):
            b.cyl(x, y, h / 2, h, r, key, seg=24)


def pcie_covers(b, W, D, n, z0, pitch=20.32, x_from=None, back_y=None, key="silver"):
    x = x_from
    for i in range(n):
        plain(b, x - 15, back_y, z0 + i * pitch + 2, x + 15, back_y + 1.6, z0 + i * pitch + pitch - 2, key)
        for k in range(6):
            plain(b, x - 11 + k * 4.4, back_y + 1.6, z0 + i * pitch + 6, x - 9 + k * 4.4, back_y + 1.9, z0 + i * pitch + pitch - 6, "hole")


def fan(b, cx, cy, cz, size, depth, axis="Y", blades=9):
    """Axial fan: square frame, hub and swept blades, facing along axis."""
    r = size / 2
    if axis == "Y":
        for (a0, a1) in ((-r, -r + 4), (r - 4, r)):
            plain(b, cx + a0, cy - depth / 2, cz - r, cx + a1, cy + depth / 2, cz + r, "fan_frame")
            plain(b, cx - r, cy - depth / 2, cz + a0, cx + r, cy + depth / 2, cz + a1, "fan_frame")
        b.cyl(cx, cy, cz, depth * 0.9, r * 0.32, "fan", axis="Y", seg=32)
        for i in range(blades):
            a = 2 * math.pi * i / blades
            M = Matrix.Rotation(a, 4, "Y") @ Matrix.Rotation(math.radians(28), 4, "Z")
            tmp = B()
            plain(tmp, r * 0.3, -depth * 0.25, -r * 0.13, r * 0.92, depth * 0.25, r * 0.13, "fan")
            bmesh.ops.transform(tmp.bm, matrix=M, verts=tmp.bm.verts)
            bmesh.ops.translate(tmp.bm, vec=(cx * MM, cy * MM, cz * MM), verts=tmp.bm.verts)
            merge(b, tmp)
    else:  # axis X
        for (a0, a1) in ((-r, -r + 4), (r - 4, r)):
            plain(b, cx - depth / 2, cy + a0, cz - r, cx + depth / 2, cy + a1, cz + r, "fan_frame")
            plain(b, cx - depth / 2, cy - r, cz + a0, cx + depth / 2, cy + r, cz + a1, "fan_frame")
        b.cyl(cx, cy, cz, depth * 0.9, r * 0.32, "fan", axis="X", seg=32)
        for i in range(blades):
            a = 2 * math.pi * i / blades
            M = Matrix.Rotation(a, 4, "X") @ Matrix.Rotation(math.radians(28), 4, "Z")
            tmp = B()
            plain(tmp, -depth * 0.25, r * 0.3, -r * 0.13, depth * 0.25, r * 0.92, r * 0.13, "fan")
            bmesh.ops.transform(tmp.bm, matrix=M, verts=tmp.bm.verts)
            bmesh.ops.translate(tmp.bm, vec=(cx * MM, cy * MM, cz * MM), verts=tmp.bm.verts)
            merge(b, tmp)


def merge(b, tmp):
    me = tmp.finish("_merge")
    off = len(b.bm.verts)
    remap = [b._mi(next(k for k, v in mats().items() if v == m)) for m in me.materials]
    b.bm.from_mesh(me)
    b.bm.faces.ensure_lookup_table()
    b.bm.verts.ensure_lookup_table()
    new_faces = {f for v in b.bm.verts[off:] for f in v.link_faces}
    for f in new_faces:
        f.material_index = remap[f.material_index] if f.material_index < len(remap) else f.material_index
    bpy.data.meshes.remove(me)


# ------------------------------------------------------------------ internals (representative layouts)
def gpu_card(b, x_slot, y0, y1, z_bottom, slots, kind):
    """PCIe GPU seen with the access panel off; card hangs from the board (+X) toward -X, bracket at the rear (+Y).
    RTX PRO 6000 Blackwell Workstation: flow-through, two fans, 304 mm. Max-Q: blower, 267 mm. Sizes representative."""
    thick = 20.32 * slots - 4
    h = 137.0 if kind != "rtx_pro_6000_blackwell_max_q" else 111.0
    x1, x0 = x_slot, x_slot - h
    plain(b, x0 + 4, y0 + 2, z_bottom + thick - 3, x1 - 2, y1 - 2, z_bottom + thick, "gpu_trim")      # backplate
    rbox(b, x0, y0, z_bottom, x1 - 4, y1, z_bottom + thick - 3, "gpu_shroud", 4, 3)                   # shroud
    plain(b, x0 - 0.6, y0 + 10, z_bottom + 3, x0, y1 - 10, z_bottom + 7, "gpu_trim")                  # light accent edge
    if kind == "rtx_pro_6000_blackwell_max_q":
        plain(b, x0 + 10, y1 - 40, z_bottom - 0.6, x1 - 12, y1 - 6, z_bottom, "hole")                 # blower intake
        b.cyl(x0 + h / 2, y0 + 60, z_bottom - 0.4, 0.8, 34, "fan", axis="Z", seg=40)
    else:
        for yc in (y0 + (y1 - y0) * 0.26, y0 + (y1 - y0) * 0.74):
            b.cyl((x0 + x1) / 2, yc, z_bottom - 0.4, 0.8, 50, "fan_frame", axis="Z", seg=48)
            for k in range(11):
                tmp = B()
                plain(tmp, 12, -0.5, -0.5, 47, 0.5, 2.5, "fan")
                bmesh.ops.transform(tmp.bm, matrix=Matrix.Rotation(2 * math.pi * k / 11, 4, "Z") @ Matrix.Rotation(math.radians(25), 4, "X"), verts=tmp.bm.verts)
                bmesh.ops.translate(tmp.bm, vec=((x0 + x1) / 2 * MM, yc * MM, (z_bottom - 3) * MM), verts=tmp.bm.verts)
                merge(b, tmp)
            b.cyl((x0 + x1) / 2, yc, z_bottom - 3, 4, 13, "gpu_trim", axis="Z", seg=32)
    plain(b, x1 - 3, y1, z_bottom - 4, x1, y1 + 2, z_bottom + thick, "silver")                        # bracket
    for k in range(4):                                                                                # 4 DP outputs on the bracket
        plain(b, x0 + 18 + k * 26, y1 + 2, z_bottom + 3, x0 + 34 + k * 26, y1 + 2.6, z_bottom + 9, "port")
    plain(b, x0 + 14, y0 + 40, z_bottom + thick, x0 + 34, y0 + 62, z_bottom + thick + 8, "port")      # 12V-2x6 socket
    b.cyl(x0 + 24, y0 + 51, z_bottom + thick + 30, 44, 4, "cable", axis="Z", seg=10)                  # power lead


def dimms(b, x_board, y_center, z_center, n, along="Z", spread=9.0, length=133.0):
    for i in range(n):
        off = (i - (n - 1) / 2) * spread
        if along == "Z":
            plain(b, x_board - 34, y_center + off - 3, z_center - length / 2, x_board, y_center + off + 3, z_center + length / 2, "dimm")
            plain(b, x_board - 36, y_center + off - 0.6, z_center - length / 2, x_board - 34, y_center + off + 0.6, z_center + length / 2, "gold")
        else:
            plain(b, x_board - 34, y_center - length / 2, z_center + off - 3, x_board, y_center + length / 2, z_center + off + 3, "dimm")


def tower_cooler(b, x_board, yc, zc, h=160, w=125, d=90):
    for i in range(int(d / 3)):
        y = yc - d / 2 + i * 3
        plain(b, x_board - h, y, zc - w / 2, x_board - 25, y + 0.5, zc + w / 2, "alu_fin")
    for k in range(6):
        b.cyl(x_board - h / 2 - 12, yc - d / 2 + 10 + k * (d - 20) / 5, zc, h - 30, 3.2, "copper", axis="X", seg=12)
    fan(b, x_board - h / 2 - 12, yc - d / 2 - 14, zc, 120, 25, axis="Y")


def psu_box(b, x0, y0, z0, x1, y1, z1, fan_mm=None, fan_face="Z+"):
    rbox(b, x0, y0, z0, x1, y1, z1, "psu", 2, 2)
    if fan_mm:
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        b.cyl(cx, cy, z1 + 0.4, 0.8, fan_mm / 2, "hole", axis="Z", seg=40)
        for k in range(5):
            b.cyl(cx, cy, z1 + 1.0, 0.6, fan_mm / 2 * (0.25 + 0.15 * k), "silver", axis="Z", seg=40, r2=fan_mm / 2 * (0.25 + 0.15 * k) - 0.8)


def board(b, x_board, y0, y1, z0, z1, key="pcb", detail=True):
    plain(b, x_board - 1.6, y0, z0, x_board, y1, z1, key)
    if not detail or (y1 - y0) < 150:
        return
    plain(b, x_board - 24, y1 - 60, z1 - 120, x_board - 1.6, y1 - 4, z1 - 10, "graphite")            # rear I/O shroud
    for k in range(10):                                                                               # VRM fins
        plain(b, x_board - 20, y1 - 250 + k * 5, z1 - 40, x_board - 1.6, y1 - 248 + k * 5, z1 - 12, "graphite")
    rbox(b, x_board - 12, (y0 + y1) / 2 - 40, z0 + 40, x_board - 1.6, (y0 + y1) / 2 + 40, z0 + 100, "graphite", 3, 2)  # chipset sink
    for k in range(6):                                                                                # SATA / headers
        plain(b, x_board - 8, y0 + 20 + k * 12, z0 + 20, x_board - 1.6, y0 + 28 + k * 12, z0 + 32, "port")
    for dz in range(0, 24, 4):                                                                        # 24-pin ATX bundle
        b.cyl(x_board - 30, y0 + 10, z0 + 150 + dz, 60, 1.8, "cable", axis="X", seg=8)
    for dz in range(0, 12, 4):                                                                        # EPS bundle
        b.cyl(x_board - 30, y1 - 160, z1 - 8 - dz, 50, 1.8, "cable", axis="X", seg=8)


def m2(b, x_board, yc, zc, n):
    for i in range(n):
        plain(b, x_board - 3.5, yc - 40, zc - 11 + i * 26, x_board - 1.6, yc + 40, zc + 11 + i * 26, "dimm")


# ------------------------------------------------------------------ model recipes
def tower_shell(b, W, D, H, body="black_satin", r=10, panel=True, rear="silver", feet_h=12):
    """Monocoque tower: body (minus the -X access panel when cut away), rear plate, feet."""
    t = 2.0
    if panel:
        rbox(b, -W / 2, -D / 2, feet_h, W / 2, D / 2, H, body, r, 4)
    else:      # open: everything except the -X skin
        rbox(b, W / 2 - t, -D / 2, feet_h, W / 2, D / 2, H, body, 1, 2)               # +X skin
        rbox(b, -W / 2, -D / 2, H - t, W / 2, D / 2, H, body, 1, 2)                   # top
        rbox(b, -W / 2, -D / 2, feet_h, W / 2, D / 2, feet_h + t, body, 1, 2)         # floor
        rbox(b, -W / 2, -D / 2, feet_h, W / 2, -D / 2 + 22, H, body, r, 4)            # front fascia block
        rbox(b, -W / 2, D / 2 - 3, feet_h, W / 2, D / 2, H, rear, 1, 2)               # rear plate
        plain(b, -W / 2, -D / 2 + 22, H - 6, -W / 2 + 6, D / 2 - 3, H, body)          # panel rail
        plain(b, -W / 2, -D / 2 + 22, feet_h, -W / 2 + 6, D / 2 - 3, feet_h + 6, body)
    feet(b, W, D, inset=28, h=feet_h, r=16)


def tower_internals(b, W, D, H, cfg, feet_h=12, psu_where="bottom"):
    xb = W / 2 - 22                       # board plane, +X side
    y0, y1 = -D / 2 + 60, D / 2 - 8
    board(b, xb, y0 + 40, y1, feet_h + 60, H - 30)
    zc_cpu = H - 110
    yc_cpu = D / 2 - 160
    plain(b, xb - 8, yc_cpu - 40, zc_cpu - 40, xb - 1.6, yc_cpu + 40, zc_cpu + 40, "ihs")
    if cfg.get("cooler", "tower_air") == "tower_air":
        tower_cooler(b, xb, yc_cpu, zc_cpu, h=min(165, W - 60), w=125, d=95)
    else:                                  # liquid / representative: cold plate + tubes + radiator at front
        plain(b, xb - 20, yc_cpu - 35, zc_cpu - 35, xb - 8, yc_cpu + 35, zc_cpu + 35, "copper")
        for dz in (-12, 12):
            b.cyl(xb - 26, yc_cpu - 160, zc_cpu + dz, 300, 5, "cable", axis="Y", seg=12)
        plain(b, -W / 2 + 30, -D / 2 + 26, H - 300, W / 2 - 40, -D / 2 + 56, H - 40, "alu_fin")
        for z in (H - 240, H - 110):
            fan(b, 0, -D / 2 + 70, z, 120, 25, axis="Y")
    nd = cfg.get("dimm_slots", 0)
    if nd:
        per = nd // 2
        dimms(b, xb, yc_cpu - 95, zc_cpu, per, along="Z")
        dimms(b, xb, yc_cpu + 95 if yc_cpu + 95 + per * 4.5 < y1 else yc_cpu + 75, zc_cpu, per, along="Z")
    # PCIe slots and GPUs, from just below the CPU downward (bracket end at the rear)
    n_slots = cfg.get("pcie_slots", 4)
    z_top = zc_cpu - 110
    gpu_n = cfg.get("gpu", 0)
    kind = cfg.get("gpu_class", "")
    slots_each = 2
    glen = 267.0 if kind == "rtx_pro_6000_blackwell_max_q" else 304.0
    z = z_top
    for i in range(gpu_n):
        z -= slots_each * 20.32
        if z < feet_h + 140:
            break
        gpu_card(b, xb - 2, D / 2 - 8 - glen, D / 2 - 8, z, slots_each, kind)
    for k in range(n_slots):
        plain(b, xb - 9, D / 2 - 8 - 89, z_top - 10 - k * 20.32 - 4, xb - 2, D / 2 - 8, z_top - 10 - k * 20.32 + 4, "chip")
    m2(b, xb, y0 + 120, feet_h + 140, min(cfg.get("m2", 2), 4))
    # PSU(s)
    for i, p in enumerate(cfg.get("psu", [])):
        if psu_where == "bottom":
            psu_box(b, -W / 2 + 12 + i * ((W - 30) / max(1, len(cfg["psu"]))), D / 2 - 205, feet_h + 4,
                    -W / 2 + 12 + (i + 1) * ((W - 30) / max(1, len(cfg["psu"]))) - 4, D / 2 - 6, feet_h + 90, fan_mm=80)
        else:
            psu_box(b, -W / 2 + 14, D / 2 - 200 - i * 96, H - 104, xb - 40, D / 2 - 6 - i * 96, H - 16, fan_mm=None)
    # front drive bays and cable runs (representative)
    for k in range(3):
        plain(b, -W / 2 + 20, -D / 2 + 30, feet_h + 30 + k * 30, -W / 2 + 120, -D / 2 + 180, feet_h + 52 + k * 30, "frame_black")
    for dz in (0, 14, 28):
        b.cyl(xb - 20, -D / 2 + 260, feet_h + 120 + dz, 8, 4, "cable", axis="X", seg=10)


def dell_t6(cut):
    W, D, H = 294.1, 617.5, 449.8
    cfg = CFG["dell-pro-precision-9-t6-pw9t6260"]["components"]
    b = B()
    tower_shell(b, W, D, H, "black_satin", r=14, panel=not cut, rear="silver")
    fy = -D / 2
    # two rising-diagonal grille fields on the front
    for (u0, u1) in ((-W / 2 + 18, -12), (24, W / 2 - 18)):
        k = 0
        z = 40.0
        while z < H - 70:
            M = Matrix.Rotation(math.radians(-24), 4, "Y")
            tmp = B()
            plain(tmp, -(u1 - u0) / 2, -0.6, -1.4, (u1 - u0) / 2, 0.6, 1.4, "hole")
            bmesh.ops.transform(tmp.bm, matrix=M, verts=tmp.bm.verts)
            bmesh.ops.translate(tmp.bm, vec=((u0 + u1) / 2 * MM, (fy - 0.4) * MM, z * MM), verts=tmp.bm.verts)
            merge(b, tmp)
            z += 9.0
            k += 1
    # handle / intake recess, upper left
    plain(b, -W / 2 + 18, fy - 1.0, H - 52, -16, fy + 0.2, H - 30, "hole")
    # vertical I/O strip right of centre
    plain(b, 4, fy - 1.2, H - 250, 20, fy + 0.2, H - 40, "graphite")
    for i, zz in enumerate((H - 70, H - 90)):
        usb_a(b, 12, fy - 1.2, zz, blue=True)
    for zz in (H - 115, H - 132):
        usb_c(b, 12, fy - 1.2, zz)
    audio(b, 12, fy - 1.2, H - 152)
    power_button(b, 12, fy - 1.2, H - 56, 5)
    ry = D / 2
    ac_inlet(b, -W / 2 + 60, ry, H - 70)
    for i in range(4):
        usb_a(b, W / 2 - 70, ry, H - 140 - i * 16, plane="Y+", blue=True)
    for i in range(3):
        usb_c(b, W / 2 - 40, ry, H - 140 - i * 14, plane="Y+")
    rj45(b, W / 2 - 50, ry, H - 220)
    rj45(b, W / 2 - 50, ry, H - 240)
    pcie_covers(b, W, D, 6, 60, x_from=0, back_y=ry)
    perforation(b, ry + 1.5, -W / 2 + 20, W / 2 - 100, H - 130, H - 30, 7, 3.5, "Y+")
    if cut:
        tower_internals(b, W, D, H, cfg, psu_where="top")
    return b, (W, D, H)


def hp_z8(cut):
    W, D, H = 219.5, 559.0, 445.1
    cfg = CFG["hp-z8-fury-g6i-standard-panel"]["components"]
    b = B()
    tower_shell(b, W, D, H, "black_satin", r=18, panel=not cut, rear="graphite")
    fy = -D / 2
    # crossed diamond grille
    for ang in (35, -35):                         # slats rotate about Y: keep the field inside the face
        z = 30.0 + (W - 40) / 2 * math.sin(math.radians(35))
        while z < H - 150 - (W - 40) / 2 * math.sin(math.radians(35)):
            M = Matrix.Rotation(math.radians(ang), 4, "Y")
            tmp = B()
            plain(tmp, -(W - 40) / 2, -0.6, -0.9, (W - 40) / 2, 0.6, 0.9, "hole")
            bmesh.ops.transform(tmp.bm, matrix=M, verts=tmp.bm.verts)
            bmesh.ops.translate(tmp.bm, vec=(0, (fy - 0.4) * MM, z * MM), verts=tmp.bm.verts)
            merge(b, tmp)
            z += 11.0
    # top handle recess
    plain(b, -W / 2 + 30, -D / 2 + 30, H - 0.4, W / 2 - 30, -D / 2 + 110, H + 0.6, "hole")
    # horizontal upper-middle I/O bar (premium: 2 USB-A, 2 USB-C, headset)
    plain(b, -W / 2 + 22, fy - 1.0, H - 120, W / 2 - 22, fy + 0.2, H - 95, "graphite")
    xs = [-60, -38, -14, 6, 30]
    usb_a(b, xs[0], fy - 1.0, H - 107)
    usb_a(b, xs[1], fy - 1.0, H - 107)
    usb_c(b, xs[2], fy - 1.0, H - 107)
    usb_c(b, xs[3], fy - 1.0, H - 107)
    audio(b, xs[4], fy - 1.0, H - 107)
    power_button(b, 70, fy - 1.0, H - 107, 6)
    plain(b, -W / 2 + 26, fy - 0.8, H - 150, W / 2 - 26, fy + 0.2, H - 128, "graphite")    # covered bay
    perforation(b, W / 2 + 0.2, -D / 2 + 60, D / 2 - 60, 60, H - 60, 9, 4.5, "X+")          # tall side intake
    ry = D / 2
    ac_inlet(b, -W / 2 + 50, ry, 80)
    ac_inlet(b, -W / 2 + 50, ry, 120)
    pcie_covers(b, W, D, 7, 120, x_from=20, back_y=ry)
    if cut:
        tower_internals(b, W, D, H, cfg, psu_where="bottom")
    return b, (W, D, H)


def thelio(cut):
    W, D, H = 254.0, 384.0, 440.0
    cfg = CFG["system76-thelio-major-r5-n4"]["components"]
    b = B()
    tower_shell(b, W, D, H, "black_satin", r=16, panel=not cut, rear="graphite", feet_h=10)
    fy = -D / 2
    rbox(b, -W / 2 + 4, fy - 1.2, 14, W / 2 - 4, fy + 2.0, H - 4, "black_gloss", 14, 4)       # glossy front
    rbox(b, W / 2 - 46, fy - 3.0, H - 170, W / 2 - 18, fy - 0.8, H - 30, "silver", 12, 4)      # silver I/O capsule
    usb_a(b, W / 2 - 32, fy - 3.2, H - 55)
    usb_a(b, W / 2 - 32, fy - 3.2, H - 75)
    usb_c(b, W / 2 - 32, fy - 3.2, H - 96)
    audio(b, W / 2 - 32, fy - 3.2, H - 115)
    power_button(b, W / 2 - 32, fy - 3.2, H - 145, 6)
    for k in range(18):                                                                       # left chevron vent
        z = 60 + k * 18
        for s in (-1, 1):
            M = Matrix.Rotation(math.radians(30 * s), 4, "X")
            tmp = B()
            plain(tmp, -0.6, -18, -0.9, 0.6, 18, 0.9, "hole")
            bmesh.ops.transform(tmp.bm, matrix=M, verts=tmp.bm.verts)
            bmesh.ops.translate(tmp.bm, vec=((-W / 2 - 0.4) * MM, (s * 14) * MM, z * MM), verts=tmp.bm.verts)
            merge(b, tmp)
    perforation(b, W / 2 + 0.2, -D / 2 + 30, D / 2 - 30, H - 200, H - 30, 8, 4.0, "X+")          # right upper intake
    ry = D / 2
    for i in range(len(cfg["psu"])):
        ac_inlet(b, -W / 2 + 40 + i * 60, ry, 50)
    pcie_covers(b, W, D, 3, 130, x_from=30, back_y=ry)
    if cut:
        tower_internals(b, W, D, H, cfg, feet_h=10, psu_where="bottom")
    return b, (W, D, H)


def framework(cut):
    W, D, H = 96.8, 205.5, 226.1
    cfg = CFG["framework-desktop-ryzen-ai-max-plus-pro-495-192gb"]["components"]
    b = B()
    fy = -D / 2
    if not cut:
        rbox(b, -W / 2, -D / 2, 0, W / 2, D / 2, H, "black_satin", 5, 3)
    else:
        rbox(b, W / 2 - 1.6, -D / 2, 0, W / 2, D / 2, H, "black_satin", 1, 2)
        rbox(b, -W / 2, -D / 2, H - 1.6, W / 2, D / 2, H, "black_satin", 1, 2)
        rbox(b, -W / 2, -D / 2, 0, W / 2, D / 2, 1.6, "black_satin", 1, 2)
        rbox(b, -W / 2, -D / 2, 0, W / 2, -D / 2 + 6, H, "black_satin", 3, 2)
        rbox(b, -W / 2, D / 2 - 2, 0, W / 2, D / 2, H, "graphite", 1, 2)
    rbox(b, -W / 2 + 0.5, fy - 1.0, 0.5, W / 2 - 0.5, fy + 1.0, 42, "silver", 3, 3)          # silver lower plinth
    for i, x in enumerate((-20, 20)):                                                         # 2 expansion-card slots
        plain(b, x - 15, fy - 1.4, 12, x + 15, fy - 0.8, 32, "port")
    plain(b, -8, fy - 1.4, 36, 8, fy - 0.8, 39, "port_metal")                                 # low power button
    tw, th, gap = 27.0, 23.0, 2.2                                                             # 21 front tiles 3 x 7
    for c in range(3):
        for r_ in range(7):
            x0 = -W / 2 + 4.5 + c * (tw + gap)
            z0 = 46 + r_ * (th + gap)
            rbox(b, x0, fy - 1.8, z0, x0 + tw, fy - 0.2, z0 + th, "tile", 2, 2)
    ry = D / 2
    for col in (-22, 22):                                                                     # two-column rear mesh
        perforation(b, ry + 0.2, col - 18, col + 18, 120, H - 12, 5, 2.6, "Y+")
    usb_c(b, -30, ry, 96, plane="Y+")
    usb_c(b, -16, ry, 96, plane="Y+")
    usb_a(b, 8, ry, 96, plane="Y+")
    usb_a(b, 26, ry, 96, plane="Y+")
    rj45(b, 26, ry, 76)
    plain(b, -36, ry, 70, -20, ry + 1.2, 78, "port_metal")                                   # HDMI
    plain(b, -16, ry, 70, -4, ry + 1.2, 78, "port_metal")                                    # DP
    plain(b, -16, ry, 58, -4, ry + 1.2, 66, "port_metal")                                    # DP
    audio(b, 0, ry, 96, plane="Y+")
    ac_inlet(b, 0, ry, 22)
    if cut:
        xb = W / 2 - 4
        board(b, xb, -D / 2 + 20, -D / 2 + 190, 60, 230 - 8, detail=False)                      # mini-ITX 170 x 170
        plain(b, xb - 6, -D / 2 + 80, 120, xb - 1.6, -D / 2 + 140, 180, "ihs")                    # APU
        for k in range(8):                                                                    # LPDDR5X packages
            plain(b, xb - 3, -D / 2 + 70 + (k % 4) * 22, 100 if k < 4 else 192, xb - 1.6, -D / 2 + 86 + (k % 4) * 22, 110 if k < 4 else 202, "chip")
        for k in range(cfg["heatpipes"]):
            b.cyl(xb - 22, -D / 2 + 80 + k * 10, 150, 60, 3, "copper", axis="Z", seg=12)
        for i in range(30):
            plain(b, xb - 52, -D / 2 + 70 + i * 2.6, 110, xb - 8, -D / 2 + 70 + i * 2.6 + 0.4, 190, "alu_fin")
        fan(b, xb - 66, -D / 2 + 110, 150, 120, 25, axis="X")
        psu_box(b, -W / 2 + 4, D / 2 - 152, 4, W / 2 - 22, D / 2 - 2, 44, fan_mm=40)        # FlexATX 400 W
        m2(b, xb, -D / 2 + 150, 80, 2)
    return b, (W, D, H)


def mac_studio(cut):
    W, D, H = 197.0, 197.0, 95.0
    b = B()
    base_h = 14.0
    b.cyl(0, 0, base_h / 2, base_h, 85, "graphite", seg=96)                                  # dark integrated base
    if not cut:
        rrect_prism(b, W, D, base_h, H, 34, "silver", edge=3.0)
    else:                                                                                    # bottom cover off, shown lifted
        rrect_prism(b, W, D, base_h + 52, H, 34, "silver", edge=3.0)
        for x in (-W / 2, W / 2 - 3):
            plain(b, x, -D / 2 + 20, base_h, x + 3, D / 2 - 20, base_h + 52, "silver")
    fy = -D / 2
    usb_c(b, -40, fy, 40)
    usb_c(b, -24, fy, 40)
    plain(b, 18, fy - 0.8, 38, 44, fy + 0.2, 41.5, "port")                                    # SDXC
    b.cyl(80, fy - 0.4, 40, 0.8, 1.2, "led_off", axis="Y", seg=12)                            # status point
    ry = D / 2
    perforation(b, ry + 0.1, -W / 2 + 20, W / 2 - 20, 56, 80, 3.2, 1.4, "Y+", hexa=True, depth=0.4)  # rear vent band
    xs = [-80, -66, -52, -38]
    for x in xs:
        usb_c(b, x, ry, 36, plane="Y+")
    rj45(b, -16, ry, 36)
    usb_a(b, 6, ry, 36, plane="Y+", blue=False)
    usb_a(b, 24, ry, 36, plane="Y+", blue=False)
    plain(b, 40, ry, 33, 54, ry + 1.2, 39, "port_metal")                                    # HDMI
    audio(b, 64, ry, 36, plane="Y+")
    b.cyl(84, ry + 0.4, 36, 0.8, 4.5, "port_metal", axis="Y", seg=24)                         # power button
    b.cyl(0, ry - 0.0, 22, 1.6, 9, "port", axis="Y", seg=32)                                  # AC
    if cut:
        plain(b, -W / 2 + 6, -D / 2 + 6, base_h + 2, W / 2 - 6, D / 2 - 6, base_h + 4, "frame_black")   # internal frame
        plain(b, -W / 2 + 14, -D / 2 + 14, base_h + 30, W / 2 - 14, D / 2 - 14, base_h + 32, "pcb")     # logic board
        plain(b, -28, -28, base_h + 32, 28, 28, base_h + 35, "ihs")                                   # SoC
        plain(b, -60, -70, base_h + 35, 60, 30, base_h + 50, "copper")                                # copper heat sink
        for i in range(30):
            plain(b, -58 + i * 4, -68, base_h + 50, -57 + i * 4, 28, base_h + 66, "copper")
        for x in (-48, 48):                                                                            # two blower fans
            b.cyl(x, 58, base_h + 52, 22, 32, "fan_frame", axis="Z", seg=48)
            for k in range(28):
                a = 2 * math.pi * k / 28
                tmp = B()
                plain(tmp, 12, -0.4, -9, 30, 0.4, 9, "fan")
                bmesh.ops.transform(tmp.bm, matrix=Matrix.Rotation(a, 4, "Z") @ Matrix.Rotation(math.radians(20), 4, "Z"), verts=tmp.bm.verts)
                bmesh.ops.translate(tmp.bm, vec=(x * MM, 58 * MM, (base_h + 52) * MM), verts=tmp.bm.verts)
                merge(b, tmp)
        plain(b, -70, -D / 2 + 16, base_h + 4, 70, -D / 2 + 70, base_h + 28, "tape")                     # PSU, taped
        plain(b, -6, -D / 2 + 70, base_h + 18, 6, -10, base_h + 22, "copper")                              # bus bar
        b.cyl(0, D / 2 - 30, base_h + 14, 16, 18, "port", axis="Z", seg=32)                                # speaker
    return b, (W, D, H)


def asus_et900n(cut):
    W, D, H = 232.0, 584.0, 565.0
    cfg = CFG["asus-expertcenter-pro-et900n-g3"]["components"]
    b = B()
    if not cut:
        rbox(b, -W / 2, -D / 2, 0, W / 2, D / 2, H, "black_satin", 10, 3)
    else:
        rbox(b, W / 2 - 2, -D / 2, 0, W / 2, D / 2, H, "black_satin", 1, 2)
        rbox(b, -W / 2, -D / 2, H - 22, W / 2, D / 2, H, "black_satin", 1, 2)
        rbox(b, -W / 2, -D / 2, 0, W / 2, D / 2, 22, "black_satin", 1, 2)
        rbox(b, -W / 2, -D / 2, 0, W / 2, -D / 2 + 26, H, "black_satin", 8, 3)
        rbox(b, -W / 2, D / 2 - 3, 0, W / 2, D / 2, H, "silver", 1, 2)
    fy = -D / 2
    rbox(b, -W / 2, -D / 2 - 1.2, 0, -W / 2 + 6, -D / 2 + 30, H, "silver", 3, 3)        # silver perimeter
    rbox(b, W / 2 - 6, -D / 2 - 1.2, 0, W / 2, -D / 2 + 30, H, "silver", 3, 3)
    plain(b, -W / 2, -D / 2 - 1.2, H - 6, W / 2, -D / 2 + 30, H, "silver")
    plain(b, -W / 2, -D / 2 - 1.2, 0, W / 2, -D / 2 + 30, 6, "silver")
    plain(b, -W / 2 + 8, fy - 1.4, H - 40, W / 2 - 8, fy - 0.4, H - 12, "hole")               # dark top recess
    plain(b, -W / 2 + 8, fy - 1.4, 12, W / 2 - 8, fy - 0.4, 40, "hole")                       # dark bottom recess
    z = 56.0
    while z < H - 60:                                                                         # diagonal front grille
        M = Matrix.Rotation(math.radians(30), 4, "Y")
        tmp = B()
        plain(tmp, -(W - 70) / 2, -0.6, -1.1, (W - 70) / 2, 0.6, 1.1, "hole")
        bmesh.ops.transform(tmp.bm, matrix=M, verts=tmp.bm.verts)
        bmesh.ops.translate(tmp.bm, vec=(-14 * MM, (fy - 1.0) * MM, z * MM), verts=tmp.bm.verts)
        merge(b, tmp)
        z += 10.0
    plain(b, W / 2 - 40, fy - 1.6, H - 260, W / 2 - 16, fy - 0.4, H - 60, "graphite")        # vertical front I/O
    usb_a(b, W / 2 - 28, fy - 1.6, H - 90)
    usb_a(b, W / 2 - 28, fy - 1.6, H - 110)
    usb_c(b, W / 2 - 28, fy - 1.6, H - 132)
    power_button(b, W / 2 - 28, fy - 1.6, H - 75, 6)
    ry = D / 2
    for zc in (H - 130, H - 330):                                                              # silver circular-fan rear
        b.cyl(-30, ry + 0.4, zc, 0.8, 70, "silver", axis="Y", seg=64)
        perforation(b, ry + 1.2, -95, 35, zc - 62, zc + 62, 6, 3.0, "Y+", depth=0.4)
    for i in range(4):
        usb_a(b, W / 2 - 40, ry, H - 80 - i * 16, plane="Y+")
    for k in range(2):                                                                         # 2x 400 Gb QSFP
        plain(b, W / 2 - 62, ry, 200 + k * 22, W / 2 - 18, ry + 1.5, 216 + k * 22, "qsfp")
    rj45(b, W / 2 - 40, ry, 280)
    rj45(b, W / 2 - 40, ry, 300)
    plain(b, W / 2 - 46, ry, 320, W / 2 - 36, ry + 1, 325, "port_metal")                       # micro-USB
    plain(b, W / 2 - 46, ry, 332, W / 2 - 34, ry + 1, 338, "port_metal")                       # mini DP
    for k in range(3):
        audio(b, W / 2 - 40, ry, 350 + k * 12, plane="Y+")
    ac_inlet(b, -60, ry, 40, c19=True)
    if cut:
        xb = W / 2 - 24
        board(b, xb, -D / 2 + 40, D / 2 - 6, 30, H - 30, "pcb_blue")
        plain(b, xb - 10, -60, H - 300, xb - 1.6, 120, H - 60, "chip")                         # GB300 superchip module
        plain(b, xb - 12, -40, H - 270, xb - 10, 20, H - 210, "ihs")                            # Grace
        plain(b, xb - 12, 40, H - 270, xb - 10, 100, H - 210, "ihs")                            # Blackwell Ultra
        for i in range(60):                                                                     # large heat sink
            plain(b, xb - 150, -80 + i * 3.4, H - 320, xb - 12, -79.4 + i * 3.4, H - 50, "alu_fin")
        for k in range(8):
            b.cyl(xb - 80, -70 + k * 24, H - 185, 260, 4, "copper", axis="Z", seg=12)
        for zc in (H - 260, H - 120):
            fan(b, -30, -D / 2 + 50, zc, 140, 30, axis="Y")
        for k in range(3):                                                                      # 3 full-size PCIe beneath
            plain(b, xb - 9, D / 2 - 100, 160 + k * 40 - 4, xb - 2, D / 2 - 6, 160 + k * 40 + 4, "chip")
        plain(b, xb - 70, D / 2 - 180, 196, xb - 2, D / 2 - 6, 238, "pcb")                      # ConnectX-8
        plain(b, xb - 60, D / 2 - 170, 238, xb - 12, D / 2 - 20, 250, "alu_fin")
        psu_box(b, -W / 2 + 26, -60, 26, W / 2 - 40, D / 2 - 6, 110, fan_mm=80)                  # Titanium PSU
    return b, (W, D, H)


CFG = {}
RECIPES = {
    "dell-pro-precision-9-t6-pw9t6260": dell_t6,
    "framework-desktop-ryzen-ai-max-plus-pro-495-192gb": framework,
    "system76-thelio-major-r5-n4": thelio,
    "apple-mac-studio-m5-ultra": mac_studio,
    "hp-z8-fury-g6i-standard-panel": hp_z8,
    "asus-expertcenter-pro-et900n-g3": asus_et900n,
}


def build_device_masters(parent_coll, catalog_path, configs_path):
    """Create DEV_<id> and DEV_<id>_CUTAWAY masters (one mesh object each) under parent_coll."""
    CFG.clear()
    CFG.update(json.loads(Path(configs_path).read_text())["models"])
    cat = {m["model_id"]: m for m in json.loads(Path(catalog_path).read_text())["models"]}
    out = {}
    for mid, fn in RECIPES.items():
        for cut in (False, True):
            name = f"DEV_{mid}" + ("_CUTAWAY" if cut else "")
            b, (W, D, H) = fn(cut)
            me = b.finish(name)
            ob = bpy.data.objects.new(name, me)
            c = bpy.data.collections.new(name)
            parent_coll.children.link(c)
            c.objects.link(ob)
            dims = cat[mid]["dimensions_m"]
            lo = [min(v.co[i] for v in me.vertices) for i in range(3)]
            hi = [max(v.co[i] for v in me.vertices) for i in range(3)]
            ext = [(hi[i] - lo[i]) / MM for i in range(3)]
            want = (dims["width"] * 1000, dims["depth"] * 1000, dims["height"] * 1000)
            # every detail stays within the published envelope (ports may stand proud by a few mm)
            assert all(abs(ext[i] - want[i]) <= 8.0 for i in range(3)), (name, ext, want)
            ob["eu_model_id"] = mid
            ob["eu_display_name"] = cat[mid]["display_name"]
            ob["eu_envelope_mm_wdh"] = list(want)
            ob["eu_variant"] = "cutaway (access panel off)" if cut else "closed"
            ob["eu_flagship_configuration"] = CFG[mid]["configuration"]
            ob["eu_fidelity"] = ("Published envelope and port inventory (manufacturer-model-references-v1.json); internal "
                                 "counts/types per device-flagship-configs-v1.json; positions representative; no logos.")
            c["eu_device_master"] = mid
            out[(mid, cut)] = c
    return out
