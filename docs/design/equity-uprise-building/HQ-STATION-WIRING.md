# Equity Uprise HQ: station wiring and status register

**Status: first slice wired on a branch, not deployed.** Starting contract: [HQ-MODULE-TRAINING-COHORT-MAP.md](HQ-MODULE-TRAINING-COHORT-MAP.md) and `production/hq-module-training-map-v1.json` (draft PR #878). Each station's `wiring` block in that JSON is the machine-readable form of this page; `production/verify_hq_module_training_map.py` holds them together.

## Tour, free lab and cohort pilots

The acquisition tour on `/hq/`, the free machine-diagnosis lab on `/hq/station.html?lab=diagnose-bench-07`, the cohort pilot path and their owner and facilitator operations: [HQ-FUNNEL-LAB-PILOT.md](HQ-FUNNEL-LAB-PILOT.md). They reuse these two routes; no new page URL.

## One station ID, one app route, two ways in

Every wired station has exactly one app route, `/hq/station.html?id=<station-id>`.

- **Scroll view** (`/hq/index.html`, `js/hq/hq-scroll.mjs`): the mobile 2D way in. Floors top to bottom with a sticky elevator, one card per station with its status. Only a wired station has an **Open station** button; a station that is not wired shows a directory card and nothing to launch.
- **3D building** (`/screens/building.html`): a screen bound to a wired station opens the same route through `openStationRoute` in `js/eu-screens/enter.mjs`, carrying the existing return point, so **Back to the building** restores the floor, pose and mode. Every other screen keeps its own screen app. The 3D viewer itself stays behind its existing owner gate (see the register).

The station ID is navigation, never authorization. The station page asks `GET /v1/hq/stations/<id>` on every load and shows only what the server returns: the private view, or one plain reason (signed out, not assigned, revoked, gated, not wired). No token travels in a URL; the session is the shared M Account in the Authorization header.

## Where each station stands: HQ Interior v2

The stations sit in the HQ Interior v2 set from PR #874 (`production/hq-interior-v2/`). Each station in the map carries an `interior` block. It holds the anchor `tag` and `asset_id` from `hq-interior-v2/source/asset-map.csv`, a short label and, where a close-up exists, a render. Each floor carries its eye-level render.

The pairings are inferred from the anchor notes and are a proposal for the owner to confirm. B1 is not in the v2 set, and the roof World portal has no anchor, so both have none.

| Station | Anchor | Picture |
| --- | --- | --- |
| `f1-orientation` | 1.6 `DIRECTORY_KIOSK` | F1 floor (`F01_ENTRY`) |
| `f2-issue-desk` | 2.4 `FORUM_DISPLAY` | F2 floor |
| `f3-assignment-desk` | 3.1 `EXCHANGE_TABLE` | F3 floor |
| `f4-recording-room` | 4.4 `VOCAL_RIG` (beside the 4.5 edit desk) | `F04_EL_DESK` close-up |
| `f4-listening-wall` | 4.1 `LISTENING_SEATING` | F4 floor |
| `f4-screening-wall` | 4.2 `RELEASE_DISPLAY` | F4 floor |
| `f4-release-wall` | 4.2 `RELEASE_DISPLAY` (shared with the screening wall; owner to confirm) | F4 floor |
| `f4-edit-desk` | 4.5 `EDIT_DESK` | `F04_EL_DESK` close-up |
| `f4-archive` | 4.3 `ARCHIVE_CABINET` | F4 floor |
| `f4-brand-desk` | 4.6 `WORKPOINT` | F4 floor |
| `f4-release-control` | 4.7 `CHECKIN_KIOSK` | F4 floor |
| `f4-gear-locker` | 4.8 `GEAR_LOCKER` | F4 floor |
| `f5-source-review` | 5.4 `WORKPOINT` (source review) | `F05_EL_CARREL` close-up |
| `f6-tabletop-briefing` | 6.1 `COMMAND_TABLE` | F6 floor |
| `f6-halo-desk` | 6.8 `HALO_GLOBE` | `F06_HALO_CLOSE` |
| `f6-prim2-desk` | 6.2 `COMMAND_DISPLAY` (the one PRIM2 interface) | F6 floor |
| `l7-departure-board` | 7.1 `ROUTING_BEACON` | L7 floor |
| `b1-systems-lab`, `l7-world-portal` | none | none |

The pictures are 960 × 540 WebP copies of the committed review renders, kept in `/hq/interiors/`. `manifest.json` records each copy's source render and both SHA-256 hashes, and the map verifier checks them. They appear in three places: the floor sections of the scroll view, the head of the station page (captioned "a render of the HQ interior set, not a live view"), and the anchor line of the 3D station sheet.

They are pictures, not plans. Geometry authority stays with the Blender set and Core V2. A picture never makes a station live: status still comes only from the server. When the GPU render pass in `hq-interior-v2/HANDOFF.md` replaces the renders, regenerate the copies and the manifest.

## What decides access (all existing)

| Question | Answered by |
| --- | --- |
| Who is signed in | M Account session, verified by the Worker's `authUser` (Supabase Auth) |
| Owner controls (bind, switch off, create project, grant, revoke, create exercise) | `requireHouseOwner` (house org `mccluster`, role `owner`) |
| Booth participant | an active, unrevoked row in `creator_studio_project_members` for the bound project. The house owner opens it only as a member, never by label |
| Exercise participant | a seat in the bound cohort: `action_cohort_members` via `m_auth_user_links`, cohort `active` |
| Facilitator / reviewer | the existing learning reviewer test `learning_user_is_reviewer` (house owner or an active `learning_reviewers` row) |
| Audit | `control_audit` under the house org, capability `hq.stations` (Control's existing ledger) |
| Approvals | HSEEP ratings in `learning_hseep_evaluations` and the AAR draft/final in `learning_hseep_aar`: the existing learning record |

No second auth, database, audit ledger or cohort store. New tables (`hq_station_bindings`, `creator_studio_projects`, `creator_studio_project_members`, `creator_studio_takes`) and the private bucket `creator-studio-takes` are in **pending** migration `supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql` on the one Supabase project. They are not applied to production.

## Status register

Status words: **live** = wired, bound by the owner and switched on, so the route opens real app records through server checks. **Gated** = wired, but not bound, switched off, or its tables are not provisioned yet; the route shows the plain reason and no app. **Not wired** = no app route; directory card only. The public directory (`GET /v1/hq/stations`) computes live/gated at request time from the bindings, so the page never claims more than the database holds. A signed-in caller always gets it uncached (`private, no-store`, `Vary: Authorization`), so the scroll view and the 3D building show the same status right after a bind or a switch; a guest may be served from a 30-second cache.

| Floor | Station | In the tested build (this branch) | In production today | Scroll entrance | 3D entrance |
| --- | --- | --- | --- | --- | --- |
| F4 | `f4-recording-room` | **Live**: private Creator Studio project, consented take, reopen on a second device; unassigned, signed-out and revoked refused; the recorder withdraws consent (Worker and DB tests) | **Gated** (`not_provisioned`): pending migration, Worker not deployed | Open station | Same route from `SCR-F4-RECORDING-MONITOR-01`. **Gated**: the 3D viewer is owner-only, so participants use the scroll view |
| F1 | `f1-orientation` | **Live**: synthetic exercise check-in for a cohort seat | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F1-DIRECTORY-01`; owner-only viewer |
| F5 | `f5-source-review` | **Live**: synthetic evidence packet (hash-chained), facilitator HSEEP rating | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F5-SOURCE-DISPLAY-01`; owner-only viewer |
| F6 | `f6-tabletop-briefing` | **Live**: facilitator hotwash and AAR, draft then final (final needs a Floor 5 review) | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F6-BRIEFING-DISPLAY-01`; owner-only viewer |
| F4 | `f4-listening-wall` | **Live** (Worker tests): playback only of a bound private project's ready takes for its active members; recording and withdrawal refused (`listen_only`); a withdrawn take is never listed | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F4-DISPLAY-LISTEN`; owner-only viewer |
| F4 | `f4-edit-desk` | **Live**: the Creator Studio DAW's arrangement and mixer over the bound project (move, trim, split, undo/redo, levels, pan, EQ, compression, stereo WAV export) | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F4-EDIT-DISPLAY-01`; owner-only viewer |
| F4 | `f4-archive` | **Live**: the DAW archive: session versions (reopen any), original takes, masters, stems, beats | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F4-GALLERY-FRAME-03`; owner-only viewer |
| F4 | `f4-brand-desk` | **Live**: artwork and credits, the release request (credits browser-proven; artwork upload not) | **Gated** (`not_provisioned`) | Open station | None (no screen) |
| F4 | `f4-gear-locker` | **Live**: the DAW setup view: what this browser can do, input devices, latency. Gear loans are the separate hardware pilot | **Gated** (`not_provisioned`) | Open station | None (no screen) |
| F4 | `f4-release-wall` | **Live, public**: published creator releases from the live catalog, then Music's `/listen.html` | **Gated** (Worker not deployed) | Open station | Same route from `SCR-F4-DISPLAY-ARCHIVE`; owner-only viewer |
| F4 | `f4-release-control` | **Live, house owner only**: approve or decline release requests; publishing stays in Music review | **Gated** (`not_provisioned`) | Open station (owner) | Same route from `SCR-F4-FLOOR-CONTROL-01`; owner-only viewer |
| B1 | `b1-systems-lab` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| F2 | `f2-issue-desk` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| F3 | `f3-assignment-desk` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| F4 | `f4-screening-wall` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| F6 | `f6-halo-desk` | Not wired (no screen) | Not wired | Card only | None |
| F6 | `f6-prim2-desk` | Not wired (no screen) | Not wired | Card only | None |
| L7 | `l7-departure-board` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| L7 | `l7-world-portal` | Not wired | Not wired | Card only | Owner-only sandbox screen app |

The owner-only sandbox screen apps are training clones, not working labs; this register does not present them as stations.

## The F4 booth

1. The owner creates a private project (`POST /v1/hq/admin/projects`; the owner becomes its first member), grants members by account ID, and binds `f4-recording-room` to it. A member who is refused sees their own account ID to give the owner.
2. A member opens the station, reads the consent statement (`hq-booth-test-take-v1`), ticks it, records in the browser, listens back and saves. The server refuses a take whose consent version or statement digest does not match, and the database refuses a take row without consent; consent and file never change once saved, and takes are never deleted through this path.
3. The file goes to the private bucket through a one-time signed upload URL; playback is a two-minute signed link. Any active member on any signed-in device can play a ready take. Revocation keeps the row (`revoked_at`) and fails closed on the next call.
4. **Withdrawing consent.** The person who recorded a take can withdraw it at the booth (`POST …/takes/<take>/withdraw`, reason optional). The house owner can do it for them on request (`POST /v1/hq/admin/projects/<project>/takes/<take>/withdraw`, the request noted as the reason). Either way:
   - the row, its consent record and the audit row (`hq.studio.take_withdrawn`) stay;
   - status becomes `withdrawn` for good, and the database refuses any later change or deletion;
   - playback answers 410 and the listening wall never lists it;
   - other members stop seeing it, including through RLS; the recorder still sees it, marked withdrawn.

   The file stays in the private bucket: nothing is deleted through this path. Whether and when withdrawn files are purged is an owner decision (release blocker 7).

   Withdrawal refuses new playback requests immediately. A storage URL already issued before withdrawal can
   remain usable until its two-minute expiry; a file already downloaded cannot be recalled. The browser proof
   checks the new-request refusal and retained object, not immediate invalidation of old signed URLs.

## The F4 listening wall

`f4-listening-wall` binds to a private Creator Studio project like the booth (owner controls: **Bind to f4-listening-wall**, usually the booth's project) and opens in playback-only mode (wiring step `listen`). Active members see and play the project's ready takes; signed-out, unassigned and revoked accounts are refused the same way as at the booth. Recording, finalizing and withdrawing answer 409 `listen_only`. It does not publish anything: the takes stay private to the project's members.

## Floor 4 in the Creator Studio DAW

Every bound Floor 4 project station (`f4-recording-room`, `f4-edit-desk`, `f4-listening-wall`, `f4-archive`, `f4-brand-desk`, `f4-gear-locker`) now opens the Creator Studio DAW: the same component and the same private project that `creator.html?project=…` opens, at the view the station's wiring step names. The booth's record, consent and withdrawal and the wall's playback above happen inside the DAW. The station API's own rules (`listen_only`, consent, withdrawal) are unchanged, and the DAW's `/v1/hq/studio/…` routes check the same membership. Owner decisions of 2026-11-29: the listening wall's DAW is locked to Review with no Record tab, and a master can be released only with the separate release consent of everyone who recorded a take in it. The Release Wall is public; Release Control is house-owner only. The contract, the per-anchor table, the browser privacy rules and the known gaps are in [CREATOR-STUDIO-DAW.md](CREATOR-STUDIO-DAW.md). The DAW's tables are a separate pending file (PROMOTION-ORDER section 25), so these stations stay **Gated** (`not_provisioned`) until it is applied.

## The synthetic cohort exercise (F1 → F5 → F6)

Fictional data only, marked on every screen and refused without an explicit synthetic acknowledgement.

1. The owner creates the exercise for one active cohort (`POST /v1/hq/admin/exercises`; a `learning_hseep_exercises` row, `[SYNTHETIC]` title, `SIMULATION` mode, scenario `EU-HSEEP-SHELTER-WEATHER-V1`) and binds F1, F5 and F6 to it with that cohort.
2. **F1 check-in**: a cohort seat joins the roster (`learning_hseep_participants`, player) and opens a sandbox lab session with a `start` evidence event.
3. **F5 evidence review**: the participant submits a packet (two to five fictional sources, uncertainty, conclusion) as an `artifact` event on their hash-chained session. A facilitator rates it against the scenario's evaluation criteria (P/S/M/U, strength or area for improvement).
4. **F6 facilitator debrief**: hotwash notes and the AAR, saved as draft, then final. Finalizing needs at least one Floor 5 review. Participants read the AAR once it is final.

The F1 station's own sandbox scenario in the map (`EU-PSC-VITA-INTAKE-V1`) is unchanged; the exercise binding decides which session a check-in opens.

## Verification

- `scripts/test-hq-stations-db.sh`: the pending migration on a throwaway PostgreSQL 16 as the real API roles, applied twice, behaviour tests (consent required, take immutability, RLS for member, stranger, revoked and anon, binding checks), then rollback and re-apply.
- `scripts/e2e/hq-stations.e2e.mjs`: the real Worker handler and pages against that schema behind a real PostgREST, Auth and Storage doubles, Chromium with a fake microphone, phone viewport. Covers both entrances, the second device, every refusal, revocation through the owner controls, the exercise end to end, the audit rows, the HQ Interior v2 pictures and anchors, and `scrollWidth === clientWidth` at 390 px (26 checks).
- `workers/mccluster/test/hq-stations.test.mjs` (with an in-memory PostgREST stand-in: the booth's take list, consent withdrawal by the recorder and by the owner on request, playback refused after withdrawal, the listening wall's playback-only refusals, and the fresh directory for signed-in callers), `scripts/test/hq-stations.test.mjs`, `production/verify_hq_module_training_map.py`.
- The end-to-end browser run (`scripts/e2e/hq-stations.e2e.mjs`) includes the listening wall's private playback,
  recording/withdrawal refusals, confirmation/cancellation of self-withdrawal, the recorder's retained entry,
  other members losing the take, revoked-member denials and the withdrawal audit event. The directory assertion
  now expects five wired and eight directory-only stations. `CHROMIUM_PATH` can select an installed browser.

### 2026-11-29 backlog rehearsal

The review topic is based on #889 head `1c17576434a888aa81fc1327d73f83d2aba14e38`, with the
withdrawal visibility fix and regression additions above. Current main
`251dde77be4f749585c2caa94a8d5e8ef51b08ec` includes #878 and reconciles with the stack without a
content conflict. The original #879, #888 and #889 branches remain unchanged.

Both DB scripts passed on native PostgreSQL 16.11, including their rollback/re-apply paths. The station
browser rehearsal passed **26/26** with PostgREST 12.2.12 and Chromium 137.0.7151.0; the free-lab and
booking rehearsal passed **17/17** with the same native database engine and the funnel harness's
PostgREST subset. Focused HQ tests passed **27/27**, map verification **8/8**, and the building context
audit passed with 664 indexed files. The local CLI adapter executes the original SQL through the
Postgres driver and strips only psql metadata commands; it is not a simulated database.

Auth and Storage are doubles, the microphone is fake, and checkout is a **local Stripe test stand-in**.
This proves browser flows, role handling and pending SQL on disposable data; physical-device recording,
real Supabase Auth/Storage, Stripe sandbox and deployed/live behavior remain separate proof. The
canonical repository Secret scan also passed after removing a committed synthetic Stripe-shaped
fixture; staging now generates an explicitly marked local stand-in and requires an explicit test key
before real Stripe mode can start. No credential was rotated because that fixture was invented.

## Release blockers (owner decisions)

1. Apply the pending migration to Supabase `zmnhbrjyhxzhkxmhkexs` (production schema change; owner approval).
2. Deploy Worker `mccluster` with `workers/mccluster/src/hq/stations.js`, and publish `/hq/` with the site.
3. Decide whether station members (not only the house owner) may enter the 3D building viewer. Until then the 3D entrance is gated for participants and the scroll view is their way in.
4. Bind the booth to a real private project and the exercise to a real cohort, then switch them on.
5. Confirm the station-to-anchor pairings above, or move a station to a different HQ Interior v2 anchor.
6. Consent wording: `hq-booth-test-take-v1` still reads "I can ask the project owner to remove it". That remains true, and members can now also withdraw a take themselves. Decide whether the statement should say so (a new version) and whether it needs legal review before real people record.
7. Retention for withdrawn takes: keep the file in the private bucket (today), or purge it after a set period while keeping the row and audit trail. Purging is a storage deletion, so it needs the owner's rule first.
