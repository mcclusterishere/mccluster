# Handoff — Equity Uprise HQ Interior Rebuild v2 (Blender set, Floors 1–7)

> **BRANCH OF RECORD: `claude/equity-uprise-hq-rebuild-zoz1v7`** (owner, 2026-11-28: "Merge into zoz1v7").
> It merges `claude/project-thread-xk3442` (vendor monitors and building electronics, 86/86) with this branch's
> owner-directed floating Halo Globe (`b4c2ede8a`). The `.blend`, build report, verification JSON and inventory CSV
> were rebuilt from the merged code. Build on `zoz1v7`; `xk3442` is superseded and kept for history.


Paste the prompt below into the next agent session.

## RESUME HERE (updated 2026-11-28 23:45 UTC, cloud session; branch `claude/equity-uprise-hq-rebuild-zoz1v7`)

**State now**
- Code: the merged branch, including `8d0ca4fd2` (vendor register 1.1.1, sourced dimensions for the QMX3 box, Altronix
  TM400, Cisco switch and Panduit patch panel).
- `EU_HQ_Interiors_v2.blend`, `EU_HQ_Interiors_v2-build-report.json`, `hq-interior-v2-verification.json` and the
  inventory CSV were rebuilt from that code and committed. **86/86** in a fresh process. Build counts
  (`ELECTRONICS floor placed unplaced`): 1 98 0, 2 73 2, 3 86 0, 4 120 0, 5 110 0, 6 105 0, 7 27 4.
- **Renders:** `renders/` holds the pass rendered from THIS build (vendor register 1.1.1, 86/86; cloud CPU,
  2026-11-29 01:44 UTC, commit `7472af077`). It covers:
  - every `F0X_TOP/EYE/BOARD`;
  - the eight `F0X_EL_*` close-ups;
  - `F01_ENTRY`;
  - `BEFORE_F01/F06_*`;
  - the Halo hero shots (`F06_HALO_CLOSE` at 200 samples, `F06_HALO_SUITE` at 128, 1920×1080);
  - 88 studio views in `renders/devices/`, with `flagship_studio_sheet.jpg`;
  - the recomposed `renders/compare/` sheets.

  It supersedes the PR #880 pass (vendor register 1.1.0). Known flaw: the two Sentrol 1078 studio views are badly
  framed, because the part is about 25 mm. These are review quality on CPU; the GPU pass below is the
  final-quality refresh.

**Do next, in order (best on Prime: Cycles on the GPU)**
1. Studio sheets: `render_device_studio.py -- --outdir <png>/devices --samples 64`. Then make JPEGs in
   `renders/devices/` and a contact sheet `renders/devices/flagship_studio_sheet.jpg`.
2. All views: `render_hq_interior_v2.py -- --outdir <png> --samples 64`. The default list is every `F0X_TOP/EYE/BOARD`,
   `F06_HALO_CLOSE`, `F06_HALO_SUITE`, `F01_ENTRY`, every `F0X_EL_*` close-up and `BEFORE_F01/F06_*`. Render one at a
   time. On Prime, set `cycles.device = "GPU"` (the script forces CPU at line 37; change it locally or add a flag).
3. Halo hero shots, final quality: `--views F06_HALO_CLOSE --samples 200 --res 1920x1080 --bounces 16`, then
   `--views F06_HALO_SUITE --samples 128 --res 1920x1080 --bounces 12`.
4. Make JPEGs in `renders/`, then run `compose_review_sheets.py <png> <pack> <this folder>` (writes `renders/compare/`).
5. Update README, the renders paragraph below and `PROJECT-STATE.md`. Run
   `production/audit_building_context.py --write`, then the same without `--write`. Run the hygiene, repo-source and
   program-coverage gates. Revert the machine-path-only noise in `equity-uprise-program-coverage-report.json`. Commit
   with the session trailers and push to this branch only.
6. Report to the owner (see "Owner decisions still open" below, plus the six unplaced devices and the drawing-only
   values: CAB-B4 outer size, Sentrol flange, AR3100 rail setback).

Do not apply `git stash@{0}` if it exists on the old container; it is superseded monitor work.

**Core rendering (separate work, not this set).** The owner said "ship core rendering". The Core production job
pipeline is PR [#882](https://github.com/mcclusterishere/mccluster/pull/882) (`claude/relaxed-bardeen-p395y8` → `main`):
CI 18/18 green, mergeable, 66/66 production tests pass. **Not merged.** Gates, in order:
- finish the s31 proof on Prime (the Prime session is running it);
- apply `supabase/pending/production_pipeline_v1.sql` per `supabase/pending/PROMOTION-ORDER.md` (the cloud session's
  Supabase connector failed to connect);
- merge only on the owner's explicit "merge 882"; deploy `mccluster-mcp`; promote `deploy/ovh-production` with
  `promote-ovh-production.yml` (`PROMOTE_OVH`).

That job type renders only the pipeline's own shots, through named actions with no script field, so it cannot run this
HQ build. Rendering HQ through Core needs a new named job type (for example "render committed `.blend` at commit X with
cameras Y"), which is its own reviewed change.

**Prime access.** Remote Control lists `mccluster`, `mccluster-s31-proof`, `Equity Uprise App` and `System32` on Prime.
None of them is served to cloud sessions. A Claude Code session running on Prime itself is the working path.

---

You are picking up the Equity Uprise HQ Interior Rebuild v2: an editable Blender set for Floors 1–7. Repo:
`mcclusterishere/mccluster`, branch **`claude/equity-uprise-hq-rebuild-zoz1v7`** (pushed; merged with `claude/project-thread-xk3442`). Work folder:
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
- `hq-interior-v2-verification.json`: 86/86 checks pass in a fresh Blender process (v2.1 + electronics).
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
1. **Renders.** The Halo hero shots were re-rendered for the floating globe in the cloud session:
   `renders/F06_HALO_CLOSE.jpg` (1920×1080, 256 samples) and `renders/F06_HALO_SUITE.jpg` (160 samples). If the
   committed versions still show rods to the ceiling, re-render them from the current `.blend`.
   - All of these predate the workstation upfit, so their desks still show the old proxy computers.
   - The F1–F5 renders predate both changes.
   - Studio sheets of the six flagship machines (`render_device_studio.py` → `renders/devices/`) were queued in the
     cloud session. If `renders/devices/` is not on the branch, they were lost: re-run it.
   - Then re-render every floor from the current `.blend`.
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
   - run `verify_hq_interior_v2.py` (expect 86/86)
   - run `render_hq_interior_v2.py --samples 64` or more; set `cycles.device = GPU` if available
3. **Compare and report** (first pass done, see step 1). After a GPU re-render, compare the renders against the boards (`renders/compare/*_board_vs_rebuild.jpg`) and report
   honestly where they match and where they don't.
4. **Owner decisions still open:**
   - McCluster office artwork for the empty slot `F06_BRAND_SLOT_mccluster-office`.
   - Halo Globe, per the owner (2026-11-28): enlarged 1.66× as the room's showcase piece (r 3.735 ft) and free-floating
     midway between floor and ceiling (centre 5.5 ft AFF, no rods or canopy, NASA Blue Marble Earth; README → "Halo Globe
     — showcase upgrade"). Open: the canonical Halo spec still says r 2.25 ft at 8.25 ft.
     Do not swap in Cesium ion imagery for a stored render (terms; see `textures/README.md`).
   - The two L7 deviations: 7.4 moved out of `F7-MECH-UNIT-01`; 7.5 is realised by the existing `F7-MECH-UNIT-02`.
   - Visual approval of the inferred board dressing (all `S…` tags in the inventory).
   - F6 preparation desks: kept next to Helen's office (east wall) as built; placement still awaits owner confirmation.
   - Where the F1–F6 reader/intercom doors are; L7 access point and decoder mounting; F2 AV camera wall; monitor picks.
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

State (2026-11-28, cloud pass on branch `claude/project-thread-xk3442`, fast-forward of `zoz1v7`):
1. **Workstations, DONE:** 29 on F1–F6 (Dell Pro Precision 9 T6, Framework Desktop 495, System76 Thelio Major, Mac
   Studio M5 Ultra, HP Z8 Fury G6i, ASUS ET900N G3), built by `eu_hq_devices.py` (closed + `_CUTAWAY` masters, envelopes
   asserted, sources in `device-flagship-configs-v1.json`).
2. **Monitors, DONE:** 50 of 54 F1–F6 proxies swapped (`eu_hq_electronics.py` → `MONITORS`, `MONITOR_BY_LEVEL`):
   F1 Dell UltraSharp 52 (intake credenza U2725QE), F2/F3 EIZO CG3100X, F4 Apple Studio Display XDR, F5 HP Z27k G3,
   F6 ASUS ProArt PA27UCX-K. Pairs nudged by (W − 610)/2 + 0.5 mm. The other 4 lost their supports in v2.1. B1 unchanged.
3. **Building electronics, DONE:** 619 of 625 registered F1–L7 non-computer devices placed as vendor masters
   (`F0X_EL_*`) on real surfaces (ray casts), each with `eu_connections` from the connections JSON (sandbox only).
   IDF rack (APC AR3100 with Cisco/Panduit/Corning/Crestron/Q-SYS/APC gear) on F1–F6; F4–F6 rack-face proxies moved to
   `F0X_Superseded_by_vendor_electronics`. Six unplaced, with reasons (README).
4. **Sentrol 1078 contacts, DONE where a door exists:** the two L7 headhouse doors. The F1–F6 readers stand in open
   floor without a door (owner question).
5. **Verifier, DONE:** 86/86 (five electronics checks added).
6. **Renders:** studio sheets in `renders/devices/`, all floors re-rendered, eight `F0X_EL_*` close-ups,
   `compose_review_sheets.py` re-run. The Halo hero shots (`F06_HALO_CLOSE`, `F06_HALO_SUITE`) and `BEFORE_*` were
   not re-rendered in this pass.
7. **Not done, Prime only:** the Prime rebuild (Prime offline) and the `get-it-back` episode work (renders on Prime,
   uncommitted worktree there).
8. **Still to source:** `pending_types` (fire-alarm read-only gateway, B1 only; keyboard and mouse per line, not in
   the registry) and the `unsourced` values listed in the register.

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
