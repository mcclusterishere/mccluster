# Site 0 visual derivative (not canonical)

`PRIM3_Site0_Master_Facility_v04_visual01.glb` is a **presentation copy** of the canonical master
`../PRIM3_Site0_Master_Facility_v04.glb`. It is not a new master and does not replace v04. Geometry
authority stays with v04, its manifest and `../AGENTS.md`.

What it adds, per mesh, with nothing else changed:

- flat outward normals (ten v04 nodes are wound inside out; see below), tangents, and UVs
  box-projected in metres at each material's tile size;
- one PBR material per surface kind (concrete floor, wall, core, shell, road, flight deck, runway,
  ramp, painted steel, grating, hazard paint, glass, shaft enclosure), textures embedded as JPEG.

What it keeps, checked by `../tools/check_visual_derivative.py` (exit 0 = pass):

- the same 120 nodes in the same order, with the same parents and names;
- the same translation, rotation and scale on every node;
- the same set of vertex positions on every mesh node;
- the forbidden PRIME spur nodes absent.

Its result and hashes are in `PRIM3_Site0_Master_Facility_v04_visual01_manifest.json`.

It carries none of the viewer's dressing (glazing mullions, shaft cages, rails, lane paint, light
fixtures, interior lights, the grade). Those are built at run time by the desktop viewer
(`PRIM3/desktop/scripts/site0_look.gd` and `facility.gd`) and never enter the asset, so the base
asset stays empty as `../AGENTS.md` requires.

## Rebuild

```
GODOT=/path/to/godot PRIM3/desktop/build.sh --sync
godot --headless --path PRIM3/desktop -s res://tools/export_site0_visual.gd
python3 assets/3d/prim3-site0/tools/check_visual_derivative.py --write-manifest
```

## Inside-out nodes in v04 (recorded, not fixed in the master)

These ten nodes have every triangle wound inwards. The original viewer drew both faces, which hid
it; any renderer that culls back faces (three.js default, Godot, game engines) shows them inside out.
The derivative and the viewer re-wind them from the signed volume; the master is untouched.

`L1_GROUND_DEFENSE_FLOOR`, `L2_BUSINESS_AVIATION_FLOOR` (both written by
`../tools/carve_l1_l2_void.py`), and all eight `R1_/R2_ARMORED_DRIVE_RAMP_*` segments.

## Texture credits

Poly Haven, CC0: Concrete Floor Worn 001, Concrete Wall 006, Asphalt 02, Corrugated Iron 02,
Metal Grate Rusty, used from `assets/3d/prim3-tactics/pbr/` (see `../../prim3-tactics/CREDITS.md`).
The hazard stripe texture is generated in code. No other images were used.
