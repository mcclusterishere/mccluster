# Site 0 visual refinement, first pass (2026-11-29)

Owner ask: make the Site 0 facility look as clean and realistic as possible, with every tool available,
without changing the approved layout. Brief: the handoff package `PRIM3-Site-Zero-Claude-Handoff-Approved-Floors.zip`
(HANDOFF.md, prompt.json, MANIFEST.json, nine approved floor references B5–L4).

**Status: provisional full pass.** The brief asked for an L1/L2 slice first and a review before
extending. The look is driven by node names, so it applies to all nine levels at once; treat
everything outside L1 and L2 as provisional until the owner has looked at it.

## Where the work is

| What | Path |
| --- | --- |
| Look module (materials, render meshes, light, post, presets) | `PRIM3/desktop/scripts/site0_look.gd` |
| Viewer (looks, views, dressing, HUD) | `PRIM3/desktop/scripts/facility.gd` |
| Capture flags | `PRIM3/desktop/scripts/main.gd` |
| Geometry-preservation tests | `PRIM3/desktop/tests/site0_look_test.gd` |
| Visual derivative GLB + manifest | `assets/3d/prim3-site0/visual/` |
| Derivative export / check | `PRIM3/desktop/tools/export_site0_visual.gd`, `assets/3d/prim3-site0/tools/check_visual_derivative.py` |

The desktop project is on PR #875's branch, not on main; this work is stacked on it.

## Authority checks (measured)

- `PRIM3_Site0_Master_Facility_v04.glb` on this branch: SHA-256 `9b2a5508…d4bd`, 95,068 bytes. It
  matches the v04 manifest and the packaged copy in the handoff. It is unchanged by this work.
- The handoff's `AGENTS.md` matches the repo's (the differences are line endings only).
- The desktop snapshot in the handoff (`0d4df6f5`) is commit `0d4df6f5` on
  `claude/project-thread-o7ycdg` (PR #875). Its `facility.gd`, `environment.gd`, `ui.gd` and
  `project.godot` match the package.

## Change log

### Shape (presentation only; no canonical vertex, node or transform changed)

- Each master mesh is drawn from a render copy with the **same vertex positions**: flat outward
  normals, tangents, and UVs box-projected in metres. Before, the 8-vertex boxes were drawn without
  normals and with both faces, so every edge was soft and every face the same shade.
- Dressing built beside the master (never parented into it) and toggled with its level:
  glazing mullions and transoms on programme rooms; steel cage members and ring beams on the V1/V2
  heavy-lift shafts; hazard bands round every lift platform and pad and round the L2 void edge;
  handrails on the north entry bridge and the B1 observation bridge; lane paint on the L1 road;
  centre-line, side stripes, threshold bars and edge lights on the L3 runways; ribbon glazing on the
  shell at the L1 and L2 storeys.
- No bevels or added thickness on canonical nodes. That needs mesh edits the brief keeps behind the
  v04 contract; see "Not done".

### Material

One shared material per surface kind, read from the canonical node name (`kind_of`):

| Kind | Nodes | Source (CC0 Poly Haven unless noted) | Tile |
| --- | --- | --- | --- |
| floor | plates, galleries, aprons, landings, bridges | Concrete Floor Worn 001 | 4 m |
| wall / core / shell | ramp walls, tunnels / stair and lift cores / shell | Concrete Wall 006 | 6 / 5 / 9 m |
| road / deck / runway | L1 road / L3 deck / runways, lanes, escape strip | Asphalt 02, three tints | 7 / 9 / 7 m |
| ramp | R1/R2 drive ramps | Concrete Floor Worn 001, darker, stronger normal | 3 m |
| steel | gates, portals, blast lock | Corrugated Iron 02, painted blue-grey, metallic 0.55 | 3 m |
| grate | lift platforms, transfer pads, drone pad | Metal Grate Rusty, tinted cooler (still reads rust-brown; see below) | 2 m |
| hazard | L2 slot frames, L3 aperture frames | stripes generated in code, world triplanar | 2.4 m |
| glass | programme rooms, L4 tower, formal entry | transparent, low roughness | — |
| cage | V1/V2 shaft volume | faint dark glass (the cage members carry the read) | — |

Colour maps are sampled as sRGB, normal and roughness as data (StandardMaterial3D does this).
The grade uses Concrete Pavement at 8 m with a second layer at 110 m on UV2 so tiling never reads
from the air.

### Lighting and post

- Physical sky; warm late-afternoon sun (31° up, from the south-east) with soft PSSM shadows whose
  range follows the camera; a cool unshadowed sky fill so shadow sides stay readable.
- Interiors: a warm 3500 K-ish ceiling grid of linear fixtures per storey (emissive, one MultiMesh per
  level) and the omni lights they stand for, cooler key lights over the V1/V2 mouths on L1 and L2.
- SDFGI (6 cascades), SSAO, SSIL, SSR, light volumetric fog, glow from emissives only, AgX tone
  mapping, auto exposure. Depth fog is aerial perspective only (~12 % at 600 m), not a wall.
- Plans and the section switch fog off: they are drawings.

### Performance

| | before (plain) | after, High | after, Low |
| --- | --- | --- | --- |
| Draw calls, eye-level L1 | 100 | 360 | 233 |
| Draw calls, exterior | 155 | 352 | 271 |
| Primitives, eye-level L1 | 2.9 k | 88 k | 67 k |
| Primitives, exterior | 3.6 k | 89 k | 78 k |

(Godot `RenderingServer` counters at capture, including shadow passes. The plain look has no shadows.)

- Shared materials (13 for the whole facility) instead of one per mesh; back-face culling instead of
  double-sided drawing.
- Every repeated detail is a MultiMesh: one draw per kind per level.
- Interior lights are unshadowed, fade out past 700 m and do not light volumetric fog; Low halves them.
- Only the sun casts shadows; glass, cages' enclosures, fixtures and paint do not.
- **Low preset** (and automatically on the OpenGL fallback): no SDFGI, SSIL, SSR or volumetric fog,
  2 shadow splits, 2048 atlas, 64-px sky radiance updated incrementally, FSR at 77 %.
- Timing was not measured: the only GPU here is the software rasteriser (lavapipe), where a
  High frame takes seconds. Frame-time numbers need the owner's machine.

## Tests (exact results)

```
godot --headless --path PRIM3/desktop -s res://tests/run_tests.gd
PRIM3 desktop rules tests: 58 passed, 0 failed

godot --headless --path PRIM3/desktop -s res://tests/site0_look_test.gd
PRIM3 Site 0 look tests: 223 passed, 0 failed

MCCLUSTER_GODOT_BIN=… node --test scripts/test/prim3-desktop.test.mjs
# tests 8   # pass 8   # fail 0

python3 assets/3d/prim3-site0/tools/check_visual_derivative.py
names_order_parents, transforms_equal, vertex_positions_equal, forbidden_absent,
render_attributes, images_embedded: all true (exit 0)
```

`site0_look_test.gd` loads v04 raw and through the viewer and compares: node names, order and
parents; every canonical node's transform; each render mesh's vertex positions against the master's;
outward normals on every box; no missing textures; all nine level toggles hide and show (dressing
with them); every B-level node below the L1 datum; no dressing or lights inside the master; every
view; the plain look restoring the master's own meshes; the Low preset.

Not run: the Windows build, a frame-time benchmark on real hardware, the studio playtests with the
facility (the playtests do not load it and nothing they use changed), `tools/check_shell_datum.py`
(it needs the fitted shell, which is not in the repository).

## Renders

In `docs/prim3/site0-visual-2026-11-29/` (01–14 before/after pairs, 15 material strip, 16 Low preset).
The grate tint was cooled once more after pairs 01–14 were taken; the material strip shows the
final value. A tint cannot fully remove the rust colour from that texture: a clean galvanised
grating set would be a better source if the owner wants it.

Matched pairs (same camera, FOV, resolution 1600×900; plain look left, realistic right) are attached
to the PR: overview, exterior, section, eye-level L1, eye-level L2, nine north-up plans B5–L4, and the
material strip, plus the Low preset at three of the same cameras. Exposure is not matched: the plain
look has none to match (no tone mapping or auto exposure). Screenshots are visual evidence only; the
measurements are the tests above.

## Found while doing it (owner decisions, nothing changed)

1. **Ten v04 nodes are wound inside out**: `L1_GROUND_DEFENSE_FLOOR`, `L2_BUSINESS_AVIATION_FLOOR`
   (written by `tools/carve_l1_l2_void.py`) and all eight `R1_/R2_ARMORED_DRIVE_RAMP_*`. The old
   viewer drew both faces, which hid it. Anything that culls back faces (three.js default, Godot,
   game engines) shows them inside out. The viewer and the derivative re-wind them; the master is
   untouched. Fixing the master means a new master version.
2. **Two nodes sit below the L1 datum**: `NORTH_MAIN_ENTRY_BRIDGE` (y 0.045–0.075 against the datum
   at 0.130, so 15–23 m under grade at SCALE 273) and the base of `SHELL_MAIN_RECTANGLE` (0.030,
   27 m under). With the grade on they are partly buried. The Grade toggle shows them.
3. **Handedness.** v04 is +Y up, +X east, +Z north. Seen from above in a right-handed renderer
   (Godot, three.js), north up puts east on the **left**, so 3D plans are mirror images of the SVG
   plans and the approved references, which plot east on the right. The before and after plans
   agree with each other. Whether the building or the drawings are the mirror is the owner's call.
4. The approved L2 reference shows a **proposed south wall opening and painted strip**. It is a
   proposal on the reference, not in v04, and was not built.
5. The interior is 3.3 % taller than the fitted shell (already recorded in `AGENTS.md`). Untouched.

## Not done

- **No .blend.** Blender is not reachable from this environment (blender.org is blocked). The
  editable source is the Godot viewer; the derivative GLB opens in Blender for anyone who wants one.
- No edits to canonical geometry: no bevels, slab thickness or junction detailing on v04 nodes.
- The mission boards (`environment.gd`) and gameplay are untouched.
- Normal maps are not marked as normal maps on import (the textures are copied in by `build.sh`
  without `.import` overrides), so they use colour compression. They render correctly; switching to
  RGTC would save VRAM.

## Carry-over to the web game (three.js)

- Same material table and tile sizes; `MeshStandardMaterial` with `map` (sRGB), `normalMap`,
  `roughnessMap` (linear).
- The visual derivative GLB already carries normals, tangents, metre UVs and materials, so the web
  can load it in place of the plain master for display (keep the master for logic).
- Re-wind the ten inside-out nodes, or the web shows them inside out once back-face culling is on.
- Dressing as `InstancedMesh`, one per kind per level.
- Light: `Sky` or an HDRI for IBL plus one shadowed sun; `ACESFilmic` or `AgX` tone mapping; SSAO via
  the postprocessing pass on desktop only. SDFGI has no direct equivalent: bake light probes or use
  the HDRI for ambient.
