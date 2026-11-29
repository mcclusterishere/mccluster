# Equity Uprise Building — Master Context Index

> This is the human-readable map. The exhaustive file list is `BUILDING-FILE-INDEX.json`.

[Owner-reviewed HQ interior concept boards and Blender asset map](references/hq-interior-concept-v2/README.md) (F1–F7; visual and prop-placement reference only).

## 0. Mandatory context

- `AGENTS.md` — local agent contract.
- `README.md` — front door/read order.
- `PROJECT-STATE.md` — current completion/maturity/next-work ledger.
- `HISTORICAL-REFERENCE-BUILDS.md` — V1 + assembled-building references.
- `BUILD-PIPELINE.md` — canonical build progression.
- `BUILDING-FILE-INDEX.json` — exhaustive tracked-file index.
- `production/audit_building_context.py` — index/context validator.

## 1. Authority hierarchy

- `REFERENCE-AUTHORITY.md`
- `BUILDING-CORE-V2-SPEC.md`
- `production/building-core-v2.json`
- `production/core-v2-floor-programs.json`
- `production/equity-uprise-capability-map-v2.json`
- external repo capability audit: `../EQUITY-UPRISE-REPO-AUDIT.md`
- external building inventory: `../EQUITY-UPRISE-BUILDING-INVENTORY.md`

These two external documents remain where they are because current capability provenance and validators reference them. They are indexed here so they are not missed.

## 2. Current building stack

- B1: `BASEMENT-B1-UNDERGROUND-OPERATIONS-PROGRAM.md`
- Floor 1: `FLOOR-01-ARRIVAL-ORIENTATION-INTAKE-360-SPEC.md`
- Floor 2: `FLOOR-02-PUBLIC-FORUM-360-SPEC.md`
- Floor 3: `FLOOR-03-FELLOWSHIP-NETWORK-360-SPEC.md`
- Floor 4: `FLOOR-04-MEDIA-CULTURE-360-SPEC.md`
- Floor 5: `FLOOR-05-POLICY-PROOF-360-SPEC.md`
- Floor 6: `FLOOR-06-PENTHOUSE-COMMAND-360-SPEC.md`
- Level 7: `FLOOR-07-ROOF-MOBILITY-PORTAL-360-SPEC.md`
  - reconciliation: `FLOOR-07-PROGRAM-RECONCILIATION.md`
  - preservation map: `FLOOR-07-V1-V2-PRESERVATION-MAP.md`
  - ecosystem routing: `FLOOR-07-ECOSYSTEM-ROUTING-CONTRACT.md`
  - inventory/builder: `production/floor-07/floor-07-object-inventory.json`, `production/floor-07/build_equity_uprise_floor_07_v2.py`

Each floor has a companion schematic basis and a production package under `production/floor-XX/`.

## 3. Floor 1 current merge work

Read together:
- `FLOOR-01-V1-V2-MERGE-MAP.md`
- `FLOOR-01-DIGITAL-TWIN-PROGRAM.md`
- `FLOOR-01-SITE-EGRESS-SIMULATION.md`
- `production/floor-01/`
- `references/floor-01/`
- `references/floor-01-site/`
- V1 references under `references/archive/core-v1/floor-01/`

## 4. B1 / underground

- `BASEMENT-B1-UNDERGROUND-OPERATIONS-PROGRAM.md`
- `UNDERGROUND-TUNNEL-NETWORK-SPEC.md`
- `production/basement-b1-program.json`
- `production/basement-b1/`
- `production/underground-tunnel-network.json`
- `references/basement-b1/`

## 5. Whole-building assembly

Current source:
- `production/build_equity_uprise_building_v2.py`
- `production/generated/equity-uprise-building-core-v2.glb`
- `production/generated/equity-uprise-building-core-v2-report.json`
- root public viewer: `../../../equity-uprise-building-core-v2-3d.html`

Historical whole-building reference is documented in `HISTORICAL-REFERENCE-BUILDS.md`.

## 6. Plans / active references

- `references/core-v2-plan-generation-manifest.json`
- `references/equity-uprise-core-v2-plan-contact-sheet.png`
- `references/floor-01/` through `references/floor-07/`
- `references/floor-01-site/`
- `references/basement-b1/`

Historical references stay under `references/archive/`.

## 7. Validation / generation

Primary validators/generators live under `production/`:
- repo-source coverage
- authority hygiene
- program coverage
- plan generation + semantics
- combined building generation + verification
- Floor 1 / B1 simulation boundary
- building context/index audit
- B1→Level 7 vertical-circulation walkability audit (`production/audit_vertical_circulation_walkability.py`)
- detailed Level 7 inventory / visual-completeness build gate

CI entrypoint:
- `.github/workflows/equity-uprise-core-v2-ci.yml`

Public deploy pipeline:
- `.github/workflows/deploy-pages.yml`

## 8. Public viewers

Tracked from repo root because Pages serves them there:
- `equity-uprise-building-core-v2-3d.html`
- `equity-uprise-floor-01-3d.html`
- `equity-uprise-floor-02-3d.html`
- `equity-uprise-floor-03-3d.html`
- `equity-uprise-floor-04-3d.html`
- `equity-uprise-floor-05-3d.html`
- `equity-uprise-floor-06-3d.html`
- `equity-uprise-floor-07-3d.html`

## 9. Exhaustive inventory

Do not rely on this markdown page for every path. `BUILDING-FILE-INDEX.json` is generated from tracked files and is the exhaustive source for navigation coverage. Run the context audit before work.


## Detailed B1 current-pass implementation

B1 now follows the same hardened floor workflow:
- `BASEMENT-B1-UNDERGROUND-OPERATIONS-PROGRAM.md`
- `BASEMENT-B1-PROGRAM-RECONCILIATION.md`
- `BASEMENT-B1-V1-V2-PRESERVATION-MAP.md`
- `BASEMENT-B1-SCHEMATIC-PLAN-BASIS.md`
- `production/basement-b1/basement-b1-object-inventory.json`
- `production/basement-b1/build_equity_uprise_basement_b1_v2.py`
- generated detailed B1 GLB/report under `production/generated/`
- standalone review viewer: `equity-uprise-basement-b1-3d.html`

The combined Core V2 chassis remains vertical-continuity authority; the detailed B1 asset is the visual/interior implementation at -13.5 ft.


## Whole-building facade + systems authority

The next building-wide realism pass is now governed by:
- `BUILDING-SYSTEMS-AND-FACADE-CORE-RULES.md`
- `EXTERIOR-FACADE-UPGRADE-SPEC.md`
- `INTERIOR-ENVELOPE-AND-GEOMETRY-UPGRADE-SPEC.md`
- `BUILDING-SERVICES-NERVOUS-SYSTEM-SPEC.md`
- `VERTICAL-DISTRIBUTION-AND-RISER-SPEC.md`
- `FACADE-BRANDING-AND-SIGNAGE-SPEC.md`
- `production/building-services-core-v2.json`
- `production/facade-system-core-v2.json`
- `production/vertical-risers-core-v2.json`
- `production/interior-envelope-audit.json`

This snapshot defines authority only. No facade, riser or interior geometry is considered implemented by the presence of these files.


## Detailed exterior facade implementation

Current-pass facade implementation is coordinated by:
- `EXTERIOR-FACADE-UPGRADE-SPEC.md`
- `FACADE-BRANDING-AND-SIGNAGE-SPEC.md`
- `production/facade-system-core-v2.json`
- `production/facade/facade-module-inventory.json`
- `production/facade/build_equity_uprise_facade_v2.py`
- generated facade GLB/report under `production/generated/`
- combined review viewer: `equity-uprise-building-core-v2-3d.html` with `?view=facade`

The facade uses the existing 18 ft structural grid with a 6 ft secondary module and is a separate coordinated shell layer so approved floor interiors/core geometry are not destructively rebuilt.


## Facade architectural finish pass

The existing facade implementation is now classified as **Facade V1 structural shell complete** and is preserved at:
- branch: `checkpoint/equity-uprise-facade-v1-structural-shell`
- starting SHA: `2fe78f264237c905cd002365de747b3da071ea5b`

Architectural-finish authority:
- `FACADE-ARCHITECTURAL-FINISH-PASS-SPEC.md`

The finish pass governs window assembly depth, corners, base/plinth, completed entrance/doors/canopy, architectural signage, crown/service-screen integration, material realism, exterior lighting and building-to-ground contact.

Finish inventory is now locked at `production/facade/facade-finish-inventory.json`, with 68 stable finish records spanning windows, frames, corners, base, entry, canopy, branding, crown, service facade, lighting and site contact.

No finish geometry is implemented by this inventory commit. The next deterministic step is builder implementation beginning with window assembly depth + base/corner finish.


## Building services / nervous system implementation

Active implementation sequence:
- `BUILDING-SERVICES-IMPLEMENTATION-PLAN.md`
- `production/building-services-core-v2.json`
- `production/vertical-risers-core-v2.json`
- `production/services/floor-services-addenda.json`

Services Steps 1–3 are complete through the B1 source-to-riser layer: the digital-twin sub-riser allocation and B1→L7 requirements are locked; the real vertical services GLB/viewer layer exists; and authorized B1 plant/source equipment now connects through representative B1 distribution geometry to all nine risers. Next is Services Step 4: Floors 1–3 representative branches/endpoints.


## Digital-to-Physical Asset Registry

Canonical Step 1 authority:
- `DIGITAL-PHYSICAL-ASSET-REGISTRY-SPEC.md`
- `production/asset-registry/asset-registry-schema-v1.json`
- `production/asset-registry/asset-registry-source-contract-v1.json`
- `production/asset-registry/verify_asset_registry_schema.py`

Purpose: preserve one canonical asset identity across the digital twin, future physical tags, training, telemetry, commissioning, maintenance and operations. Step 1 is schema/source authority only; physical identifiers and live protocol bindings are not invented.


### Step 2 populated registry
- `production/asset-registry/build_asset_registry_v1.py`
- `production/asset-registry/verify_asset_registry_step2.py`
- `production/asset-registry/generated/equity-uprise-asset-registry-v1.json`
- `production/asset-registry/generated/equity-uprise-asset-registry-step2-report.json`

Step 2 is the deterministic ingestion layer: every B1–L7 object, facade source, service family, riser allocation, capability record and building level is classified and reconciled without fabricating physical-world data.


### Step 3A B1 operational graph
- `production/asset-registry/build_asset_registry_step3a.py`
- `production/asset-registry/verify_asset_registry_step3a.py`
- `production/asset-registry/generated/equity-uprise-asset-registry-step3a-report.json`

Step 3A materializes B1 source→service→riser relationships and all declared service-family dependencies inside the same canonical registry. It is the first graph layer intended for causal lab queries and fault-propagation training.


### Step 3B floor branch / endpoint graph
- `production/asset-registry/build_asset_registry_step3b.py`
- `production/asset-registry/verify_asset_registry_step3b.py`
- `production/asset-registry/generated/equity-uprise-asset-registry-step3b-report.json`

Step 3B consumes the deterministic services branch topology after the services build and links verified canonical endpoints into the same registry while preserving semantic-only branches for lab traceability.


## Electronics / IT infrastructure

Canonical Step 4B physical-installation + Step 4C device-archetype authority/source:
- `ELECTRONICS-IT-INFRASTRUCTURE-SPEC.md`
- `production/electronics/electronics-population-policy-v1.json`
- `production/electronics/device-archetypes-v1.json`
- `production/electronics/build_equity_uprise_electronics_v1.py`
- `production/electronics/verify_equity_uprise_electronics_v1.py`

Generated electronics artifacts:
- `production/electronics/generated/equity-uprise-electronics-manifest-v1.json`
- `production/electronics/generated/equity-uprise-device-components-v1.json`
- `production/electronics/generated/equity-uprise-electronics-connections-v1.json`
- `production/electronics/generated/equity-uprise-it-lab-catalog-v1.json`
- `production/electronics/generated/equity-uprise-electronics-step4a-report.json`
- `production/electronics/generated/equity-uprise-electronics-fabric-v1.glb`
- `production/electronics/generated/equity-uprise-electronics-census-v2.glb` — Step 4D census devices and cables (layer beside the fabric)
- `production/electronics/device-census-v2.json`, `door-hardware-schedule-v1.json`, `device-variant-registry-v1.json`, `lab-partner-map-v1.json` — Step 4D authority (census, door hardware, brand/open variants, eight-level lab partner map)
- `production/electronics/verify_device_wiring_v1.py` → `generated/equity-uprise-device-wiring-v1.json` — Step 4D whole-building wiring verifier

The electronics layer extends, rather than replaces, the Digital-to-Physical Asset Registry and Step 3A/3B causal graph. Step 4B reconciles this graph with the locked Services/riser geometry: explicit panelboards, outlets, data jacks, equipment cords, routed copper/fiber/control/fire/power paths, port IDs and native physical device placement are now part of the canonical training model. Step 4C then promotes device types from schematic physical placeholders into componentized, inspectable, stateful equipment. Security cameras are the first `lab_complete` archetype.

The existing generated artifact filenames remain stable for downstream compatibility even though their internal status/version advances to Step 4B.


## Living workplace / PRIM3 occupancy authority

Canonical workplace authority:
- WORKPLACE-OCCUPANCY-AUTHORITY.md
- production/workplace-occupancy-v1.json

Equity Uprise HQ is the recurring PRIM3 workplace and visual set. It is **not** Site 0 / Root HQ.

The occupancy layer binds the existing PRIM3 ensemble to persistent desks/benches/offices across B1–F7 and defines background role populations for security, cohorts, field operations, media, research, executive command and mobility.

B1 is now a **known staffed technical-operations floor**. Room-level electrical, life-safety, telecom and tunnel controls remain restricted where appropriate, but the floor itself is not hidden and supervised learners/instructors may use the canonical SANDBOX geometry.

The occupancy layer is story/simulation authority; it does not claim real-world staffing or construction occupancy.

## Federal training authority

The canonical external training/evidence layer that binds federal programs to the building, competencies, Floor 1 scenarios and Step 4A labs is:
- `../equity-uprise-development/FEDERAL-TRAINING-CATALOG-SPEC.md`
- `../equity-uprise-development/FEDERAL-TRAINING-CATALOG.json`
- `../equity-uprise-development/FEDERAL-TRAINING-BINDINGS.json`
- `../equity-uprise-development/verify_federal_training_catalog.py`

These files are included in the building context gate as external authority. Credentials remain separate from competency mastery and all learner B1/OT activity remains sandboxed.

## Lab Runtime — Step 1 execution foundation

Canonical authority/runtime:
- `LAB-RUNTIME-SPEC.md`
- `production/lab-runtime/lab-runtime-schema-v1.json`
- `production/lab-runtime/equity-uprise-lab-runtime.mjs`
- `production/lab-runtime/verify_lab_runtime_v1.mjs`

Step 1 converts the existing 40 Step 4A lab definitions into deterministic sandbox sessions with lifecycle control, abstract fault activation, learner inspection/action events, success-criterion evidence, completion gating, reset and replayable evidence export. The runtime is browser-compatible and dependency-free so later viewer integration can consume the same engine.

LIVE execution is explicitly forbidden. Step 2 is the electronics/asset-state binding layer.

### Step 2 electronics / asset-state binding
- `production/lab-runtime/equity-uprise-electronics-sandbox.mjs`
- `production/lab-runtime/verify_electronics_sandbox_v1.mjs`

Step 2 binds the session engine to canonical Step 4A assets and typed connections. Fault injection now changes independent SANDBOX asset/link/service state with deterministic propagation and exact-ID evidence. Reset restores baseline; LIVE control remains forbidden.

### Step 3 CISA / IT-OT guided incident scenarios
- `production/lab-runtime/cisa-itot-scenario-pack-v1.json`
- `production/lab-runtime/equity-uprise-guided-scenarios.mjs`
- `production/lab-runtime/verify_cisa_itot_scenarios_v1.mjs`

Step 3 promotes IT-LAB-029, IT-LAB-038 and IT-LAB-039 into executable guided scenarios with objective gates, allowlisted simulated actions, decision validation, deterministic remediation, state-backed evidence and canonical criterion completion. CISA course bindings remain supporting evidence only; learner B1/OT work remains sandboxed.

### Step 4 building-operations exercises
- `production/lab-runtime/fema-building-ops-scenario-pack-v1.json`
- `production/lab-runtime/equity-uprise-building-ops-runtime.mjs`
- `production/lab-runtime/verify_fema_building_ops_scenarios_v1.mjs`

Step 4 executes the eight existing Floor 1 building-operations scenarios with canonical object state, prerequisite gates, deterministic decisions, simulation-only resolution and evidence capture. FEMA and other federal bindings remain instructional mappings only; LIVE building control remains disabled.

### Step 5 Floor 1 public-service labs
- `production/lab-runtime/public-service-scenario-pack-v1.json`
- `production/lab-runtime/equity-uprise-public-service-runtime.mjs`
- `production/lab-runtime/verify_public_service_scenarios_v1.mjs`

Step 5 turns the existing `privacy_error_intake` scenario into three executable synthetic-case labs spanning IRS VITA/TCE workflow discipline, OHRP participant-centered consent/privacy handling, and cross-program intake privacy containment. The runtime uses existing Floor 1 reception/intake objects and rejects real-PII fixtures.

### Step 6 assessment / evidence layer
- `production/lab-runtime/equity-uprise-assessment-runtime.mjs`
- `production/lab-runtime/assessment-policy-v1.json`
- `production/lab-runtime/verify_assessment_runtime_v1.mjs`

Step 6 provides one bounded Level 1 assessment layer for the executable lab families. It records action sequence, errors, blocked actions, hints, timing, safety violations, evidence metadata/hashes, AI-assistance declarations, and rubric-linked competency evidence. Automation is capped below human `Verified` authority and simulation cannot become `Applied` evidence merely through runtime completion.

### Step 7 difficulty progression
- `production/lab-runtime/difficulty-progression-policy-v1.json`
- `production/lab-runtime/equity-uprise-difficulty-runtime.mjs`
- `production/lab-runtime/verify_difficulty_progression_v1.mjs`

Step 7 adds Foundation → Technician → Admin → Advanced → Expert progression above the Step 6 assessment layer. Guidance, fault disclosure, hints, artifact expectations and scenario-complexity qualification become progressively stricter while canonical scenario logic and competency rubrics remain unchanged.



### Step 8 deep 3D viewer integration
- `production/lab-runtime/equity-uprise-viewer-lab-integration.mjs`
- `production/lab-runtime/verify_viewer_lab_integration_v1.mjs`
- canonical viewer: `equity-uprise-building-core-v2-3d.html`

Step 8 completes the original Lab Runtime sequence by adapting canonical runtime snapshots into digital-twin presentation state. The existing viewer remains the only building viewer: Lab mode overlays canonical electronics/object/path/area state, runtime-backed system status, difficulty-filtered learner tasks, bounded assessment feedback and anonymous synthetic people-state markers. Viewer interactions dispatch through the runtime and rerender from the resulting snapshot; they do not directly mutate the simulated building.

### Step 9 distributed whole-building practical labs
- `production/lab-runtime/distributed-building-scenario-pack-v1.json`
- `production/lab-runtime/learner-experience-v1.json`
- `production/lab-runtime/equity-uprise-electronics-sandbox.mjs`
- `production/lab-runtime/equity-uprise-guided-scenarios.mjs`
- `production/lab-runtime/equity-uprise-viewer-lab-integration.mjs`
- `production/lab-runtime/verify_viewer_lab_integration_v1.mjs`

Step 9 adds floor-scoped asset/cable selectors, executable labs on B1 and every occupied level through the roof, and cross-floor incidents that traverse upper-floor access/backbone infrastructure toward B1.

The canonical learner presentation is now **symptom-first rather than engineering-first**. `learner-experience-v1.json` maps the existing deterministic scenarios into plain-language work tickets using the loop **OBSERVE → HYPOTHESIZE → TEST → FIX → VERIFY**. Foundation and Technician users begin with a human report, friendly action labels and bounded diagnosis choices; raw target selectors, JSON input and assessment internals are moved behind instructor/technical disclosure. Beginner sessions do **not** force Engineering/X-Ray on startup. Advanced/Admin/Expert use may still reveal engineering state according to difficulty and instructor intent.

The first explicit PRIM3 reinforcement binding is the Floor 2 Wi-Fi outage (`IT-LAB-017`): after successful diagnosis and verification, the learner can open **Got WiFi?** as a post-lab refresher. This is reinforcement, not the primary lesson or proof of mastery.

### Step 10 Server Lab — hands-on rack / server hardware (owner, 2026-11-03)
- `SERVER-LAB-SPEC.md`
- `production/electronics/server-lab-hardware-v1.json`
- `production/lab-runtime/equity-uprise-server-lab-runtime.mjs`
- `production/lab-runtime/server-lab-scenario-pack-v1.json`
- `production/lab-runtime/verify_server_lab_v1.mjs`
- page: `equity-uprise-server-lab-3d.html` (owner-gated), `js/server-lab/`, `css/server-lab.css`

MDF rack 01 in B1 (42U EIA-310, mirrors `B1-TELECOM-RACKS-01-I001`) and a generic 2U/1U server built from data. Four levels on the existing runtime chain: L1 Identify (IT-LAB-041), L2 Rebuild (IT-LAB-042), L3 Bring-up (IT-LAB-043), L4 Troubleshoot (IT-LAB-044..051, injected hardware faults on the sandbox clone of `B1-SRV-HYP-01-I001`). Step 6 assessment; SANDBOX only; generic unbranded hardware.


## v3 interiors, brand slots and model consistency (2026-11-03)

- `production/hq-interior-v2/` — HQ Interior Rebuild v2: editable Blender set `EU_HQ_Interiors_v2.blend` for Floors 1–7 built from the approved HQ Interior Concept v2 pack on the Core V2 shell; builder, instanced kit, layout, v2.1 merge with the existing v3 interior layer and device layer (`hq_interior_v2_merge.py`), flagship workstation, vendor monitor and building-electronics upfit (`eu_hq_devices.py`, `eu_hq_electronics.py`, `device-vendor-register-v1.json`; sandbox connection records only), fresh-process verifier (86/86), asset inventory keyed to the overlay tags, review renders and device studio sheets. Read its `README.md` (inferred placements and deviations listed there).
- `production/interiors/furniture-catalog-v3.json` — shared furniture types with real dimensions.
- `production/interiors/eu_furniture_kit.py` — catalog → instanced meshes for every floor builder.
- `production/interiors/audit_interior_consistency.py` — model-consistency audit (CI + deploy); report `production/generated/equity-uprise-interior-consistency-report.json`.
- `production/basement-b1/basement-b1-interior-layout-v3.json`, `production/floor-0{1..6}/floor-0X-interior-layout-v3.json` — per-floor furnishing layouts.
- `production/brand/brand-manifest.json`, `eu_brand_slots.py`, `equity-uprise-brand-slots.mjs` — brand-slot contract (assign a new logo by changing the manifest artwork).

## Screens and screen apps
- `SCREENS-AND-SCREEN-APPS-SPEC.md`
- `production/screens/build_screen_registry_v1.mjs`
- `production/screens/equity-uprise-screen-registry-v1.json`
- `production/screens/roof-destination-registry-v1.json`
- published apps: `screens/*.html`, `js/eu-screens/`; demo `screens/building.html`

Every display surface (148 screens, B1–L7) is bound to its canonical asset id and opens a full phone-first app (terminal, kiosk, NOC, cameras, studio, evidence, departures, wall) over the Lab Runtime sandbox, with an enter/return contract that brings you back to the same floor, pose and mode.

## Physical computer workbench — review-only extension (2026-11-03)

- `COMPUTER-HARDWARE-WORKBENCH.md` — 42 registered computers, physical reference profiles, shared sandbox state, tests and explicit remaining spatial bindings. Not a deployment or full-building completion claim.
- `HIGGSFIELD-EQUIPMENT-EXPLAINERS.md` — source-bound frame/storyboard handoff; no generated video or provider spend claimed.
- `production/lab-runtime/computer-hardware-profile-v1.json`
- `production/lab-runtime/equity-uprise-computer-hardware.mjs`
- `production/lab-runtime/equity-uprise-computer-view.mjs`
- `production/lab-runtime/equity-uprise-computer-workbench.mjs`
- `production/lab-runtime/verify_computer_hardware_v1.mjs`
- `production/lab-runtime/verify_computer_workbench_browser.mjs`

This extension does not change the reconciled floor programs, equipment placement authority, original server-lab scoring or #707 learning-backend status.

## Device placement reconciliation and manufacturer references

- `FLOOR-DEVICE-REPAIR-V1.md` — all-floor source repair, model proposals, passed final strict/bound diagnostic gate and remaining review gates.
- `references/device-repair-visual-v1/README.md` — 66 unmodified real phone/desktop captures from source head c17c20bf, 110/110 checks each, scoped geometry/framing review and explicit remaining limits; not geometry authority or deployment evidence.
- `DEVICE-PLACEMENT-RECONCILIATION.md` — exact baseline, historical F1 pilot, current repair sequence and live-device truth boundary.
- `MANUFACTURER-MODEL-REFERENCES.md` — eight exact product references, dimensions, source links and explicit fidelity/variant limits. These are partial exterior proxies, not approved CAD.
- `production/electronics/manufacturer-model-references-v1.json`, `manufacturer_models.py`, `test_manufacturer_models.py` — reference catalog, deterministic exterior geometry and tests.
- `production/electronics/device-placement-bindings-v1.json` and `device_placement_bindings.py` — canonical entrypoint resolving all 98 explicit bindings. No proximity or hash-derived station ownership.
- `production/electronics/device-stations-b1-v1.json`, `device-stations-f2-f3-v1.json`, `device-stations-f4-f6-v1.json` — authored station fragments, reasons and exact scenic supersession.
- `production/electronics/device-repair-b1-v1.md`, `device-stations-f2-f3-repair-report-v1.md`, `device-stations-f4-f6-repair-report-v1.md` — floor design and clearance evidence.
- `production/electronics/test_device_stations_f2_f3.py`, `test_device_stations_f4_f6.py` — persistent real-floor station regressions.
- `production/interiors/audit_device_placement.py`, `test_device_placement.py` — integrated real-mesh contact, origin/facing and monitor-intersection checks; strict/bound mode is the acceptance gate.
- `production/interiors/device-placement-audit-v1.json` — exact-source baseline, 98 unsupported contacts and 33 panel intersections.
- `production/interiors/device-placement-audit-v2.json` — historical F1-only pilot.
- `production/interiors/device-placement-audit-v3.json` — final all-floor diagnostic report: 98/98 bindings, zero unsupported contacts and zero monitor-panel intersections. Recheck source hashes and both placement/binding results after each rebuild; this is not visual or installation approval.
- `production/interiors/test_furniture_device_bindings.py` — keyboard retention and concave L-desk footprint regressions.
- `production/interiors/glb-export-equivalence-v1.json` — historical cable-metadata cleanup equivalence, not later-model or visual approval.
- `production/electronics/generated/equity-uprise-workstations-v1.glb` — derived workstation/monitor-only asset for normal room views, separate from racks/cabling/plant overlays.
- Repository `js/eu-screens/workstation-layer.mjs` and `scripts/test/eu-workstation-layer.test.mjs` — shared authored-geometry consumer and loading/visibility/state checks.

B1–F6 maker assignments are unconfirmed prospects: no supplied hardware, physical
ownership, commissioned device or live connection is asserted. The ASUS ET900N
reference covers its published main body only; installed height including
unsized projecting handles/feet is unverified. L7 stays an open roof and its
closed ProArt laptop remains a portable prospect with no permanent station.

## HQ module / training / cohort integration

- [Pre-work, station map and first vertical slice](HQ-MODULE-TRAINING-COHORT-MAP.md)
- Machine-readable proposal: production/hq-module-training-map-v1.json.
