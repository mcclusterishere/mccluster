# PRIM3 music-video sets on the HQ (Blender) — `EU_HQ_PRIM3_MV_Sets_v1.blend`

> Status: **built and machine-verified (92/92 checks in a fresh process); owner visual approval open.**
> Schematic visualization only. **NOT FOR CONSTRUCTION.** Generated images are never geometry authority.

Owner, 2026-11-29: "look at the lyrics that are associated with prim3 the whole album … make sure it has elements it
can put in each music video and scenes for each music video built as environments around the city of bridge port map
… mainly … the building itself and the internals of it and the hardware in it like the cameras, wifi points, plumbing
… anything that would be missing we need to make sure we create and we also need to do a refinement pass over all the
equipment and make sure it's technically accurate, shaded well enough to look hyper realistic".

The plan, track by track, is [`docs/music/prim3/MUSIC-VIDEO-SCENE-PLAN.md`](../../../../../music/prim3/MUSIC-VIDEO-SCENE-PLAN.md)
(13 tracks, 93 timed scenes, generated from the album record and the timed lyric files). This folder builds the HQ
side of it: a **new** set file made from the v2.2 interior set (`../EU_HQ_Interiors_v2.blend`, opened read-only and
never written) with everything the videos need.

## What the build adds (in `build_prim3_mv_sets.py` order)

| Step | What | Count |
| --- | --- | --- |
| 1 | **Missing props** (`eu_prim3_props.py`, register `prim3-mv-prop-register-v1.json`): SDR and whip antenna, Wi-Fi audit appliance, RFID research tool, USB keystroke injector, RF shield box, 5-bay NAS, open 3.5 in HDD, smart meter (ANSI form 2S), A19 smart bulb, smartwatch, smartphone, sub-250 g drone, cable teaching board (13 cables + PC 99 jack row), phone-repair kiosk, open four-post B1 rack frame | 16 masters, envelopes asserted |
| 2 | **Services layer** (`equity-uprise-building-services-core-v2.glb`): domestic water, sanitary/vent, storm, fire protection, HVAC, normal/emergency power, data, BAS, fire alarm, security, lighting controls, AV, lightning protection; installed finishes (type L copper, red sprinkler steel, black cast iron, galvanised duct, EMT, aluminium ladder tray, listed cable jackets) | 921 imported; the Step 7 floor devices that duplicate the v2 vendor electronics, and the B1 solid rack blocks, sit in a hidden, excluded collection (kept, not deleted) |
| 3 | **Code mounting heights** (wall devices whose registry height broke the code; slid along the wall where the move met another device) | 45 moved (owner-approved, now in the registry): 12 strobes to 90 in (NFPA 72 18.5.5.1, lens 80–96 in), 8 badge readers to 42 in and 25 room operator units to 46 in (ADA 308.2.1, operable parts ≤ 48 in) |
| 4 | **PBR refinement** (`eu_pbr_refine.py`) on every device, kit, shell, floor and service material: Cycles bevel normals (0.3–2 mm edge radii without touching a mesh), object-space roughness variation, moulding stipple / paint orange-peel / brushed-metal anisotropy / rubber grain / glass and display smudge on the coat layer / PCB sheen / veneer grain / copper tarnish / painted-steel edge wear; clear plastics transmit | 152 materials |
| 5 | **Prop placement** by ray cast onto real surfaces (B1 lab table, telecom rack shelves, workshop bench, F1 reception, F2 forum table, F3 tech bench, F6 command table), plus exterior/city staging outside the plate | 26 placements |
| 5b | **B1 open racks**: the canonical B1 model draws its four telecom racks as solid 8-vertex blocks, which would hide the shelves; in this set only they are replaced by open EIA-310 four-post frames of the same footprint | 4 |
| 5c | **B1 light**: the canonical B1 fixtures are meshes with no emitters (B1 rendered black); real area lights at the 18 fixtures plus 11 room panels | 29 lights |
| 6 | **Scene cameras**: one per HQ scene of the plan, in per-track collections `PRIM3_MV_Sets/MV01_got-wifi` … `MV13_ghost-in-the-wires`, each carrying its cue, time, location and action | 79 |

## Run

```bash
blender -b --factory-startup --python build_prim3_mv_sets.py -- --repo <repo>          # ~30 s
blender -b --factory-startup --python verify_prim3_mv_sets.py -- --repo <repo>         # writes prim3-mv-verification.json
blender -b EU_HQ_PRIM3_MV_Sets_v1.blend --python render_prim3_mv.py -- --outdir <png> --props 1 --scenes MV13-S02,MV01-S02
python3 docs/music/prim3/build_scene_plan.py            # regenerate the plan (add --check in CI)
```

The cloud session used the `bpy` 4.2.0 module (Python 3.11) on CPU. On Prime, Blender 4.2 LTS or later opens the file;
for final frames switch Cycles to the GPU.

## Verification (`prim3-mv-verification.json`)

92/92: source set and plan hashes unchanged since the build; every prop master's envelope against its register entry
and no logo material; masters excluded from the view layer; every placement rests on its recorded support (within
0.02 ft) and no other object's geometry enters its box (vertex test, not just bounding boxes); every code-height move
applied, inside its rule, and clear of every other device; the services layer present with an installed finish on
every system and spanning B1 to the roof; every device and service material refined; 79 cameras, each inside its floor
and with a clear line to its subject.

## Honest limits and open items

- **Props are set props.** Classes name the kind of real product so it reads true on camera; no logo, lettering,
  vendor mesh or product-image texture; screens dark (on-screen content is a separate graphics pass). Envelopes marked
  `inferred` in the register (SDR case, Wi-Fi appliance, whip, RF box, smart-meter socket box, smartwatch, phone,
  kiosk) should be checked against a real unit before a close-up.
- **Code heights: approved and in the registry.** The owner approved the 45 moves on 2026-11-29; the electronics
  registry generator (`production/electronics/build_equity_uprise_electronics_v1.py`, `CODE_AFF`) now places these
  devices at code height on F1–L7. This set still applies the moves itself (`eu_code_height` on the instance and
  `code_heights` in the build report) because `EU_HQ_Interiors_v2.blend` carries the old heights until its next
  rebuild. B1's 8 matching devices (readers, strobes, room units) are unchanged pending an owner decision.
- **B1 stays the canonical B1.** The open racks, the B1 lights and the hidden services duplicates exist only in this
  set; `EU_HQ_Interiors_v2.blend` and every canonical GLB are untouched.
- **City scenes** (14 of 93) are planned against `core/data/fictional-city/places.v1.json` and the Bridgeport
  neighbourhood; the kiosk, a phone, a USB stick, a smart meter and a bulb are staged outside the plate for export,
  and the city-side items the plan lists as `city:` (night glazing, warm/cold site interiors, laundromat Wi-Fi sign,
  storefront signage, pier water, tech-pack flat-lay) are still to build in the web runtime.
- **Dive In** has no vocal take yet; its plan is the plumbing tour on fixed timecodes, to re-cut when the lyric lands.
- Real government buildings (the two Bridgeport courthouses) are never story locations.
- Not done here: on-screen graphics, character/performer capture (stays on Prime), GPU final-quality frames.
