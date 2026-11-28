# Handoff — Equity Uprise HQ Interior Rebuild v2 (Blender set, Floors 1–7)

Paste the prompt below into the next agent session.

---

You are picking up the Equity Uprise HQ Interior Rebuild v2: an editable Blender set for Floors 1–7. Repo:
`mcclusterishere/mccluster`, branch **`claude/equity-uprise-hq-rebuild-zoz1v7`** (pushed). Work folder:
`docs/design/equity-uprise-building/production/hq-interior-v2/`. Before any edit, read the root `AGENTS.md`,
`docs/design/equity-uprise-building/AGENTS.md` (and run its context audit), `REFERENCE-AUTHORITY.md`, then this folder's
`README.md`. This is a Blender set build only: no website, Worker or database changes. Never draw a logo. Never open the
canonical GLBs or any existing `.blend` for writing; save rebuilds to new paths.

**Owner's brief:** rebuild the F1–F7 interiors in a new editable Blender project on Prime (the owner's Windows HP).
Use the seven approved GPT Image boards for furniture, materials, equipment, lighting and mood, and the seven north-up
SVG overlays plus `asset-map.csv` (52 anchors) for placement. Where an image drifts, the plan wins. Requirements:

- Keep the elevator core aligned, including the F6 arrival. B1 stays the crew hub. F6 is Executive Command, with
  Matthew's suite beside the one suspended Halo Globe (no pedestal). L7 is the open roof/mobility portal.
- Use per-floor collections: Shell, ArchFinishes, Furniture, Equipment, Lighting, Cameras. Instance repeated assets.
- Keep the Arrival & Intake coat rack, the Media + Culture rooms and the Policy + Proof archives.
- The PRIM2 screen and the Halo Globe are separate interactive objects, each with its own named interaction anchor.
  McCluster office branding appears on F6 only.
- Deliver the `.blend`, an asset inventory keyed to the overlays, a top-down and an eye-level render per floor, and
  before/after views for F1 and F6. Report every inferred dimension or placement.

**Approved pack:** on Prime at `C:\Users\Mattm\Documents\Equity Uprise Show\HQ Blender Studio\References\HQ Interior Concept v2`.
It is also on branch `docs/equity-uprise-hq-interior-concepts`
([draft PR #871](https://github.com/mcclusterishere/mccluster/pull/871)), folder
`docs/design/equity-uprise-building/references/hq-interior-concept-v2`. All 17 files match its `SHA256SUMS.txt`.
The CSV, the proxy script and the 7 SVGs are also copied, with hashes, into `hq-interior-v2/source/`.

**Done and pushed:**

- `EU_HQ_Interiors_v2.blend` (Blender 4.2 format, self-contained, about 8.7 MB with packed Earth textures and device
  masters). It includes the 1.66× Halo Globe and the 29 flagship workstations described below.
- Scripts: `build_hq_interior_v2.py`, `eu_hq_kit.py`, `hq_interior_v2_layout.py`, `verify_hq_interior_v2.py`,
  `render_hq_interior_v2.py`, `compose_review_sheets.py`.
- `hq-interior-v2-verification.json`: 81/81 checks pass in a fresh Blender process (v2.1).
- **v2.1 merge** (`hq_interior_v2_merge.py`): the existing v3 interior layer, the restored builder objects and the
  device layer are back (219/286 v3 pieces kept, 67 superseded with reasons, 79/86 F1–F6 devices). See the README's
  v2.1 section before changing any placement: do NOT redraw what already exists; enhance it.
- `hq-interior-v2-asset-inventory.csv` and `EU_HQ_Interiors_v2-build-report.json`.
- `PROJECT-STATE.md`, `MASTER-INDEX.md` and `BUILDING-FILE-INDEX.json` updated. The context audit, repo-source gate
  (3,099/3,099) and program-coverage gate pass.

**How it was built:** in a cloud container, CPU only, with the `bpy` 4.2.0 module. Prime was NOT connected; no file on
Prime has been read or written yet. The owner asked to move the work to Prime. Prime's Remote Control lists `mccluster`,
`Equity Uprise App` and `System32`, but none of them is served to cloud sessions (reason not given; most likely the
Windows Claude app needs updating). `System32` should be removed from that list.

**Open tasks, in order:**

0. **Upgrade, don't replace.** Done for 131 pieces (README → "Meshes upgraded in place"). Remaining v3 meshes (task
   chairs, files, carrels, F4 set gear, rugs) can be upgraded the same way once a better kit master exists.
1. **Renders.** IMPORTANT: the 29 renders in `renders/` predate two owner changes, the 1.66× Halo Globe and the
   flagship workstation upfit. Their F6 views therefore show the old 4.5 ft globe and the old proxy computers.
   - When this handoff was written, a cloud render of `F06_HALO_CLOSE` (1920×1080, 256 samples), `F06_HALO_SUITE` and
     the F6 plan, eye and board views was still running.
   - Studio sheets of the six flagship machines (`render_device_studio.py` → `renders/devices/`) were queued after it.
   - If `renders/F06_HALO_CLOSE.jpg` or `renders/devices/` is not on the branch, those renders were lost with the
     container. Re-render them, plus all F1–F6 views, from the current `.blend`.
   **Earlier pass (cloud CPU, 2026-11-28):** `renders/` holds 29 JPEGs rendered from the committed v2.1
   `EU_HQ_Interiors_v2.blend`, which was re-verified at 81/81 before rendering: `F0X_TOP` (plan, cut at 9.5 ft AFF),
   `F0X_EYE` (datum 36,28 at 1.65 m), `F0X_BOARD` (framed like the board), `F06_HALO_SUITE`, `F01_ENTRY`, and
   `BEFORE_F01_*` / `BEFORE_F06_*` (official builder models, same cameras and ceiling lights). `renders/compare/` holds
   `F0X_board_vs_rebuild.jpg` for all seven floors and `F0X_before_after_{TOP,EYE,BOARD}.jpg` for F1 and F6. Settings:
   Cycles CPU, 40 samples + OIDN, AgX, 1280×720 (plans 1200×1200). These are review quality, not final beauty
   renders. Re-render on a GPU (step 2) for presentation quality.
   Review notes: the floors read as their boards (palettes, feature walls, PRIM2 wall, suspended Halo, suite, roof
   overlook). Differences that are deliberate: F6 shows the restored east-wall desk line (existing layer kept, plus the
   relocated prep desks); the boards' stair positions, F6 pedestal, F6 12-seat table, F5 glazed east room and F7 pergola are not
   built (plan wins). The superseded v2 renders were not committed.
   If you change the build, re-render with `render_hq_interior_v2.py`, then run
   `compose_review_sheets.py <png dir> <pack dir> <hq-interior-v2 dir>`.
2. **Rebuild and render on Prime**, with local Blender and its GPU, from the pack already on Prime. Save to a NEW path
   in the Show project, for example `...\HQ Blender Studio\EU_HQ_Interiors_v2.blend`. Keep the existing HQ files intact.
   The commands are in `README.md` → "Where it was built":
   - generate the gitignored F1–F6 GLBs with the official floor builders
   - run `build_hq_interior_v2.py --repo . --pack <pack> --out <new .blend>`
   - run `verify_hq_interior_v2.py` (expect 81/81)
   - run `render_hq_interior_v2.py --samples 64` or more; set `cycles.device = GPU` if available
3. **Compare and report** (first pass done, see step 1). After a GPU re-render, compare the renders against the boards (`renders/compare/*_board_vs_rebuild.jpg`) and report
   honestly where they match and where they don't.
4. **Owner decisions still open:**
   - McCluster office artwork for the empty slot `F06_BRAND_SLOT_mccluster-office`.
   - Halo Globe: enlarged 1.66× by the owner (2026-11-28) as the room's showcase piece (r 3.735 ft, centre 9.0 ft AFF,
     hung from the 13.0 ft deck underside, NASA Blue Marble Earth; README → "Halo Globe — showcase upgrade"). Open:
     the underside is at 5.27 ft AFF (keep-out inlay), and the canonical Halo spec still says r 2.25 ft at 8.25 ft.
     Do not swap in Cesium ion imagery for a stored render (terms; see `textures/README.md`).
   - The two L7 deviations: 7.4 moved out of `F7-MECH-UNIT-01`; 7.5 is realised by the existing `F7-MECH-UNIT-02`.
   - Visual approval of the inferred board dressing (all `S…` tags in the inventory).
   - Resolved: the three F6 preparation desks now sit next to Helen's office (east wall), with their chairs and devices.
   - v2.1: staff named at both an anchored station and their existing desk — replace, or second work point?
   - The `get-it-back` music-video scene on Prime uses the canonical Floor 6 Core v2 model, not this set; keep them separate.

**Flagship electronics upfit (owner, 2026-11-28; standing direction).** Owner, quoted exactly: "upfit all the
electronics in the place to be exact replicas inside and out of the lines of machines they are supposed to be after. the
flagships." Then: "If a computer's company makes no monitors (This is rare) try to get monitors from a specific monitor
company. We should also be making other electronics vendor specific like the cameras in the buildings, the sensors on
the doors and more. make sure these are TO SPEC and actually are 1:1 to real life in both being wired up and functional
use and also physically internally and externally perfect 1:1."

Boundaries you must keep, and tell the owner about honestly:
- No logos, wordmarks or product lettering (root `AGENTS.md`; third-party trademarks).
- No vendor CAD, meshes or product images, even when the vendor publishes STEP/DWG. Read dimensions from datasheets.
- Internals only as far as published. Mark everything else representative; never invent it.
- "Wired and functional" means binding each device to its entry in
  `production/electronics/generated/equity-uprise-electronics-connections-v1.json` (port, medium, PoE, VLAN, wireless
  link) as a sandbox simulation. Never connect a live system.
- B1, the live website's electronics GLB and the canonical registry stay unchanged. Devices the registry lacks, such as
  door position switches, are added in the set only, marked `proposed_not_registered`.

State:
1. **Workstations, DONE:** 29 on F1–F6 (Dell Pro Precision 9 T6, Framework Desktop 495, System76 Thelio Major, Mac
   Studio M5 Ultra, HP Z8 Fury G6i, ASUS ET900N G3).
   - Built by `eu_hq_devices.py`: one closed master and one `_CUTAWAY` master per model; each build asserts the
     catalog's exact envelope.
   - Sources are in `device-flagship-configs-v1.json`.
   - Wired into `build_hq_interior_v2.py` → `place_devices()` at each authored binding (0.0 ft offset from the proxies;
     `EU_HQ_Interiors_v2-build-report.json` → `device_upfit`). Verifier 81/81.
   - Studio previews show the Mac Studio, the towers and their cutaways reading correctly. The internals are dark and
     need the studio interior light that `render_device_studio.py` now adds.
2. **Vendor register, STARTED:** `device-vendor-register-v1.json` holds every pick so far with its sources, plus the
   desk-fit rule.
   - Fit rule: 22 of 32 monitor stations (all of F4, F5, F6) hold two monitors on 610 mm centres, so they need
     27-inch-class flagships. F1–F3 stations are single.
   - Monitor picks: F1 Dell UltraSharp 52 U5226KW; F2/F3 EIZO ColorEdge CG3100X (monitor maker, owner rule);
     F4 Apple Studio Display XDR (nudge each of a pair 6 mm outward); F5 and F6 need their line's 27-inch flagship
     (HP Z27k G3? ASUS ProArt 27-inch?): source the dimensions first.
   - Other picks: cameras Axis P3268-LV, access points Cisco CW9178I, readers HID Signo 40, door contacts
     Sentrol 1078.
   - Still to source: everything under `pending_types`.
3. **Next steps, in order:**
   1. Finish the monitor dimensions.
   2. Add monitor masters to `eu_hq_devices.py` (closed only, with a stand at the published height range).
   3. Swap the 62 monitor proxies in `place_devices()` the same way as the workstations.
   4. Re-verify.
   5. Bring the non-computer devices into the set. They are NOT in the `.blend` yet; positions and ports are in
      `production/electronics/generated/equity-uprise-device-components-v1.json` (819 componentized devices, absolute
      `position_ft`). Build vendor masters per type from the register and place them on F1–L7. Write each device's
      connection record (switch and port, PoE class, VLAN, wireless link) as custom properties on its instance.
   6. Add Sentrol 1078 contacts at each access-reader door.
   7. Extend the verifier: envelope versus datasheet, every device bound to a connection, no wall collisions.
   8. Render studio sheets and in-room close-ups.

**Gotchas already solved; keep them:**

- In background mode the glTF importer links objects to the scene root. The build relinks them into their source
  collection.
- Later imports reset earlier objects' transforms, so the axis fix (−90° about X) and the FFE lift are baked into mesh data.
- The builder GLBs carry colour only as a `Color` vertex attribute. The build adds the material
  `SRC_BuilderVertexColour` to display it.
- `Collection.hide_render` was not honoured in the renders, so the render script hides objects one by one.
- Workbench rendering needs EGL, which headless Linux lacks; use Cycles.
- `verify_*` rasterises at 6 in cells with a float epsilon; 3 ft doors are checked at the 30 in tier.
- The image node's SPHERE projection expects coordinates centred on (0.5, 0.5, 0.5). The Halo Earth re-centres object
  space in a Mapping node; without that the texture smears and appears mirrored.
- Device masters must stay ONE mesh object per collection under `KIT_Assets` (the verifier checks ≤ 2 objects per
  master). Device instances carry `eu_device_id`, so the pack-overlap check skips them; support is checked separately.
- Rotated grille slats can leave the envelope. `build_device_masters()` asserts every master against the catalog
  envelope (±8 mm for proud ports), so fix the recipe, never the assertion.
- Bash on this host: running several heavy renders at once slows all of them. Queue them.

Commit to the branch above. Do not push to `main` and do not open a PR unless the owner asks. End commits with the
repository's co-author/session trailer convention.
