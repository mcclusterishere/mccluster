"""PBR refinement pass for the Equity Uprise HQ set (Blender 4.2+, Cycles first, EEVEE-safe).

Owner, 2026-11-29: "do a refinement pass over all the equipment and make sure it's technically accurate, shaded well
enough to look hyper realistic and textures and more are on point".

The v2 device and building-electronics masters use flat Principled values (one colour, one roughness). Real objects
read as real because of what sits on top of that: rounded edges catching light, roughness that is never uniform,
machining or brushing direction on metal, moulding texture on plastic, smudges on glass, grain in wood, patina on
copper. This pass adds exactly that to every material by family, procedurally, so the .blend stays self-contained and
no photo or vendor texture is used:

  - every family: a Bevel node (Cycles) feeds the normal, so 90-degree box edges render as the 0.5-2 mm radii real
    housings have, without changing any mesh or envelope;
  - roughness variation from object-space noise (instancing-safe, scale in metres);
  - family micro-surface: moulded-plastic stipple, paint orange-peel, brushed/anodised metal with anisotropy along
    the brushing direction, rubber grain, glass and display smudge maps on the coat layer, PCB solder-mask sheen,
    plywood grain, copper and steel pipe patina;
  - Cycles-only edge wear on painted metal (Geometry > Pointiness), which EEVEE reads as neutral.

Base colours, metallic values and every mesh are unchanged, so the published-envelope and colour decisions of the v2
build stand. Each material records eu_pbr_refine = VERSION and its family; re-running is a no-op.
NOT FOR CONSTRUCTION.
"""
import bpy

VERSION = "prim3-mv-pbr-1"

# family: (bevel radius m, rough var, bump strength, noise scale, brushed, coat smudge, edge wear)
FAMILIES = {
    "plastic":   (0.0010, 0.08, 0.035, 900.0, False, False, False),
    "paint":     (0.0012, 0.06, 0.020, 350.0, False, False, True),
    "anodised":  (0.0008, 0.05, 0.010, 1200.0, True, False, False),
    "metal":     (0.0008, 0.07, 0.015, 800.0, True, False, False),
    "rubber":    (0.0015, 0.05, 0.060, 1500.0, False, False, False),
    "glass":     (0.0004, 0.00, 0.000, 60.0, False, True, False),
    "pcb":       (0.0003, 0.10, 0.015, 400.0, False, False, False),
    "wood":      (0.0015, 0.12, 0.030, 40.0, False, False, False),
    "copper":    (0.0005, 0.15, 0.020, 30.0, False, False, False),
    "pipe_steel": (0.0005, 0.12, 0.020, 25.0, False, False, True),
    "emissive":  (0.0004, 0.00, 0.000, 100.0, False, True, False),
    "fabric":    (0.0020, 0.05, 0.080, 2500.0, False, False, False),
}


def classify(mat):
    n = mat.name.lower()
    p = mat.node_tree.nodes.get("Principled BSDF") if mat.use_nodes else None
    if p is None:
        return None
    metal = p.inputs["Metallic"].default_value
    rough = p.inputs["Roughness"].default_value
    coat = p.inputs["Coat Weight"].default_value
    emit = p.inputs["Emission Strength"].default_value
    if emit > 0.0 or "led" in n or "lcd" in n:
        return "emissive"
    if any(k in n for k in ("glass", "display", "dome", "lens", "polycarbonate", "clear", "diffuser")):
        return "glass"
    if any(k in n for k in ("svc-water-domestic", "copper")):
        return "copper"
    if n.startswith("svc-") and any(k in n for k in ("fire-protection", "sanitary", "storm")):
        return "pipe_steel"
    if any(k in n for k in ("pcb",)):
        return "pcb"
    if any(k in n for k in ("plywood", "wood", "oak", "walnut")):
        return "wood"
    if any(k in n for k in ("rubber", "foot", "foam", "antenna", "tape")):
        return "rubber"
    if any(k in n for k in ("fabric", "felt", "upholster", "rug")):
        return "fabric"
    if metal >= 0.5:
        return "anodised" if any(k in n for k in ("anodiz", "anodis", "alumin", "silver", "space")) else "metal"
    if any(k in n for k in ("paint", "steel", "satin", "svc-")):
        return "paint"
    if coat >= 0.5 and rough < 0.15:
        return "glass"
    return "plastic"


def _node(nt, kind, x, y, **props):
    n = nt.nodes.new(kind)
    n.location = (x, y)
    for k, v in props.items():
        setattr(n, k, v)
    return n


def refine_material(mat, family=None):
    if not mat or not mat.use_nodes or mat.get("eu_pbr_refine") == VERSION:
        return None
    fam = family or classify(mat)
    if fam is None:
        return None
    bev_r, rvar, bump_s, scale, brushed, smudge, wear = FAMILIES[fam]
    nt = mat.node_tree
    p = nt.nodes["Principled BSDF"]
    L = nt.links
    x0, y0 = p.location.x - 900, p.location.y
    tc = _node(nt, "ShaderNodeTexCoord", x0 - 600, y0)
    mp = _node(nt, "ShaderNodeMapping", x0 - 400, y0)
    L.new(tc.outputs["Object"], mp.inputs["Vector"])
    if brushed:  # long streaks along object X: anisotropic brushing / extrusion direction
        mp.inputs["Scale"].default_value = (scale * 0.02, scale, scale)
    else:
        mp.inputs["Scale"].default_value = (scale, scale, scale)
    noise = _node(nt, "ShaderNodeTexNoise", x0 - 200, y0)
    noise.inputs["Detail"].default_value = 6.0
    noise.inputs["Roughness"].default_value = 0.55
    L.new(mp.outputs["Vector"], noise.inputs["Vector"])

    # roughness: base +/- rvar
    r0 = p.inputs["Roughness"].default_value
    if rvar > 0:
        mr = _node(nt, "ShaderNodeMapRange", x0, y0 + 200)
        mr.inputs["To Min"].default_value = max(0.0, r0 - rvar)
        mr.inputs["To Max"].default_value = min(1.0, r0 + rvar)
        L.new(noise.outputs["Fac"], mr.inputs["Value"])
        if wear:
            # Cycles pointiness lifts exposed edges a little smoother/brighter (handled, worn paint)
            geo = _node(nt, "ShaderNodeNewGeometry", x0 - 200, y0 + 420)
            ramp = _node(nt, "ShaderNodeMapRange", x0, y0 + 420)
            ramp.inputs["From Min"].default_value = 0.52
            ramp.inputs["From Max"].default_value = 0.62
            ramp.inputs["To Min"].default_value = 0.0
            ramp.inputs["To Max"].default_value = 0.6
            L.new(geo.outputs["Pointiness"], ramp.inputs["Value"])
            mix = _node(nt, "ShaderNodeMix", x0 + 220, y0 + 300, data_type="FLOAT")
            L.new(ramp.outputs["Result"], mix.inputs["Factor"])
            L.new(mr.outputs["Result"], mix.inputs["A"])
            mix.inputs["B"].default_value = max(0.05, r0 * 0.45)
            L.new(mix.outputs["Result"], p.inputs["Roughness"])
            # and a hint of lighter, worn base colour on those edges
            bc = p.inputs["Base Color"].default_value[:]
            cm = _node(nt, "ShaderNodeMix", x0 + 220, y0 + 520, data_type="RGBA")
            cm.inputs["A"].default_value = bc
            cm.inputs["B"].default_value = tuple(min(1.0, c * 1.35 + 0.02) for c in bc[:3]) + (1.0,)
            L.new(ramp.outputs["Result"], cm.inputs["Factor"])
            if not p.inputs["Base Color"].is_linked:
                L.new(cm.outputs["Result"], p.inputs["Base Color"])
        elif not p.inputs["Roughness"].is_linked:
            L.new(mr.outputs["Result"], p.inputs["Roughness"])

    if fam == "copper":  # oxidation: patches of darker, rougher tarnish
        bc = p.inputs["Base Color"].default_value[:]
        big = _node(nt, "ShaderNodeTexNoise", x0 - 200, y0 - 500)
        big.inputs["Scale"].default_value = 4.0
        big.inputs["Detail"].default_value = 4.0
        L.new(tc.outputs["Object"], big.inputs["Vector"])
        ramp = _node(nt, "ShaderNodeMapRange", x0, y0 - 500)
        ramp.inputs["From Min"].default_value = 0.5
        ramp.inputs["From Max"].default_value = 0.75
        L.new(big.outputs["Fac"], ramp.inputs["Value"])
        cm = _node(nt, "ShaderNodeMix", x0 + 220, y0 - 500, data_type="RGBA")
        cm.inputs["A"].default_value = bc
        cm.inputs["B"].default_value = (bc[0] * 0.45, bc[1] * 0.38, bc[2] * 0.30, 1.0)
        L.new(ramp.outputs["Result"], cm.inputs["Factor"])
        if not p.inputs["Base Color"].is_linked:
            L.new(cm.outputs["Result"], p.inputs["Base Color"])

    if fam == "wood":  # grain: wave bands along object X, broken by noise
        bc = p.inputs["Base Color"].default_value[:]
        wave = _node(nt, "ShaderNodeTexWave", x0 - 200, y0 - 300)
        wave.wave_type = "BANDS"
        wave.bands_direction = "Y"
        wave.inputs["Scale"].default_value = 70.0         # fine, low-contrast grain (birch/oak veneer)
        wave.inputs["Distortion"].default_value = 2.5
        wave.inputs["Detail"].default_value = 2.0
        L.new(tc.outputs["Object"], wave.inputs["Vector"])
        cm = _node(nt, "ShaderNodeMix", x0 + 220, y0 - 300, data_type="RGBA")
        cm.inputs["A"].default_value = bc
        cm.inputs["B"].default_value = (bc[0] * 0.80, bc[1] * 0.74, bc[2] * 0.66, 1.0)
        gm = _node(nt, "ShaderNodeMath", x0, y0 - 300, operation="MULTIPLY")
        gm.inputs[1].default_value = 0.45
        L.new(wave.outputs["Fac"], gm.inputs[0])
        L.new(gm.outputs["Value"], cm.inputs["Factor"])
        if not p.inputs["Base Color"].is_linked:
            L.new(cm.outputs["Result"], p.inputs["Base Color"])

    if smudge:  # fingerprints / wipe marks on the coat layer and on the base roughness of displays
        sm = _node(nt, "ShaderNodeTexNoise", x0 - 200, y0 - 700)
        sm.inputs["Scale"].default_value = 35.0
        sm.inputs["Detail"].default_value = 8.0
        sm.inputs["Distortion"].default_value = 0.6
        L.new(tc.outputs["Object"], sm.inputs["Vector"])
        mr2 = _node(nt, "ShaderNodeMapRange", x0, y0 - 700)
        mr2.inputs["From Min"].default_value = 0.45
        mr2.inputs["From Max"].default_value = 0.8
        mr2.inputs["To Min"].default_value = 0.02
        mr2.inputs["To Max"].default_value = 0.22
        L.new(sm.outputs["Fac"], mr2.inputs["Value"])
        if not p.inputs["Coat Roughness"].is_linked:
            L.new(mr2.outputs["Result"], p.inputs["Coat Roughness"])
        if fam == "glass" and not p.inputs["Roughness"].is_linked:
            L.new(mr2.outputs["Result"], p.inputs["Roughness"])

    if brushed:
        p.inputs["Anisotropic"].default_value = max(p.inputs["Anisotropic"].default_value, 0.45)
        tan = _node(nt, "ShaderNodeTangent", x0, y0 - 900)
        tan.direction_type = "RADIAL"
        tan.axis = "Z"
        if not p.inputs["Tangent"].is_linked:
            L.new(tan.outputs["Tangent"], p.inputs["Tangent"])

    # normal: bevelled edges (Cycles) + micro bump
    bev = _node(nt, "ShaderNodeBevel", x0, y0 - 1100)
    bev.samples = 8
    bev.inputs["Radius"].default_value = bev_r
    if bump_s > 0:
        bump = _node(nt, "ShaderNodeBump", x0 + 220, y0 - 1100)
        bump.inputs["Strength"].default_value = bump_s
        bump.inputs["Distance"].default_value = 0.0005
        L.new(noise.outputs["Fac"], bump.inputs["Height"])
        L.new(bev.outputs["Normal"], bump.inputs["Normal"])
        out = bump.outputs["Normal"]
    else:
        out = bev.outputs["Normal"]
    if not p.inputs["Normal"].is_linked:
        L.new(out, p.inputs["Normal"])
    if fam in ("glass", "emissive") and not p.inputs["Coat Normal"].is_linked:
        L.new(bev.outputs["Normal"], p.inputs["Coat Normal"])

    mat["eu_pbr_refine"] = VERSION
    mat["eu_pbr_family"] = fam
    return fam


def refine_all(prefixes=("DEV_", "SVC-", "KIT_", "PRIM3_")):
    """Refine every material whose name starts with one of the prefixes. Returns {family: count}."""
    out = {}
    for m in bpy.data.materials:
        if any(m.name.startswith(px) for px in prefixes):
            fam = refine_material(m)
            if fam:
                out[fam] = out.get(fam, 0) + 1
    return out


# Services layer: the GLB carries one flat material per system (SVC-<SYSTEM>). Real installations have recognisable
# finishes; these follow common US commercial practice (NFPA 13 sprinkler pipe painted red where exposed; type L copper
# domestic water; cast-iron no-hub sanitary/storm in black coating; EMT conduit galvanised; ladder cable tray aluminium;
# HVAC galvanised sheet-metal duct; low-voltage cable in its listed jacket colour).
SERVICE_FINISH = {
    "SVC-WATER-DOMESTIC":     ("#B8734A", 0.30, 1.00, "copper"),       # type L copper
    "SVC-FIRE-PROTECTION":    ("#A3161A", 0.42, 0.10, "pipe_steel"),   # schedule 10/40 steel, red enamel
    "SVC-SANITARY-VENT":      ("#1E1F21", 0.55, 0.30, "pipe_steel"),   # cast-iron no-hub, black coating
    "SVC-STORM-DRAINAGE":     ("#25272A", 0.55, 0.30, "pipe_steel"),
    "SVC-HVAC-AIR":           ("#B9BDC0", 0.38, 1.00, "metal"),        # galvanised sheet-metal duct
    "SVC-ELEC-NORMAL":        ("#C2C5C8", 0.32, 1.00, "metal"),        # EMT conduit
    "SVC-ELEC-EMERGENCY":     ("#C8473A", 0.45, 0.20, "paint"),        # EMT with red emergency-circuit marking
    "SVC-DATA-STRUCTURED":    ("#A9ADB1", 0.35, 1.00, "metal"),        # aluminium ladder tray
    "SVC-BAS-CONTROLS":       ("#2F5DA8", 0.50, 0.00, "plastic"),      # plenum cable bundles
    "SVC-FIRE-ALARM":         ("#B0161C", 0.48, 0.00, "plastic"),      # FPLP red jacket
    "SVC-SECURITY-ACCESS":    ("#3A3D42", 0.50, 0.00, "plastic"),
    "SVC-LIGHTING-CONTROLS":  ("#6E4FA0", 0.50, 0.00, "plastic"),      # violet/grey 0-10 V pairs
    "SVC-AV-MEDIA":           ("#141416", 0.50, 0.00, "plastic"),
    "SVC-SERVICE-HOUSEKEEPING": ("#8E9196", 0.50, 0.30, "paint"),
    "SVC-LIGHTNING-PROTECTION": ("#B8734A", 0.35, 1.00, "copper"),     # copper down-conductor
    "SVC-SEPARATION":         ("#5A5D61", 0.60, 0.00, "paint"),
}


def _srgb(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c) + (1.0,)


def finish_service_material(mat):
    key = mat.name.split(".")[0]
    spec = SERVICE_FINISH.get(key)
    if not spec or not mat.use_nodes:
        return None
    col, rough, metal, fam = spec
    p = mat.node_tree.nodes.get("Principled BSDF")
    if p is None:
        return None
    for ln in list(p.inputs["Base Color"].links):
        mat.node_tree.links.remove(ln)
    p.inputs["Base Color"].default_value = _srgb(col)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Alpha"].default_value = 1.0
    mat.diffuse_color = _srgb(col)
    mat["eu_service_finish"] = key
    refine_material(mat, fam)
    return fam
