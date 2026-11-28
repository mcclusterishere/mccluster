# Equity Uprise HQ: station wiring and status register

**Status: first slice wired on a branch, not deployed.** Starting contract: [HQ-MODULE-TRAINING-COHORT-MAP.md](HQ-MODULE-TRAINING-COHORT-MAP.md) and `production/hq-module-training-map-v1.json` (draft PR #878). Each station's `wiring` block in that JSON is the machine-readable form of this page; `production/verify_hq_module_training_map.py` holds them together.

## One station ID, one app route, two ways in

Every wired station has exactly one app route, `/hq/station.html?id=<station-id>`.

- **Scroll view** (`/hq/index.html`, `js/hq/hq-scroll.mjs`): the mobile 2D way in. Floors top to bottom with a sticky elevator, one card per station with its status. Only a wired station has an **Open station** button; a station that is not wired shows a directory card and nothing to launch.
- **3D building** (`/screens/building.html`): a screen bound to a wired station opens the same route through `openStationRoute` in `js/eu-screens/enter.mjs`, carrying the existing return point, so **Back to the building** restores the floor, pose and mode. Every other screen keeps its own screen app. The 3D viewer itself stays behind its existing owner gate (see the register).

The station ID is navigation, never authorization. The station page asks `GET /v1/hq/stations/<id>` on every load and shows only what the server returns: the private view, or one plain reason (signed out, not assigned, revoked, gated, not wired). No token travels in a URL; the session is the shared M Account in the Authorization header.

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

Status words: **live** = wired, bound by the owner and switched on, so the route opens real app records through server checks. **Gated** = wired, but not bound, switched off, or its tables are not provisioned yet; the route shows the plain reason and no app. **Not wired** = no app route; directory card only. The public directory (`GET /v1/hq/stations`) computes live/gated at request time from the bindings, so the page never claims more than the database holds.

| Floor | Station | In the tested build (this branch) | In production today | Scroll entrance | 3D entrance |
| --- | --- | --- | --- | --- | --- |
| F4 | `f4-recording-room` | **Live**: private Creator Studio project, consented take, reopen on a second device; unassigned, signed-out and revoked refused | **Gated** (`not_provisioned`): pending migration, Worker not deployed | Open station | Same route from `SCR-F4-RECORDING-MONITOR-01`. **Gated**: the 3D viewer is owner-only, so participants use the scroll view |
| F1 | `f1-orientation` | **Live**: synthetic exercise check-in for a cohort seat | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F1-DIRECTORY-01`; owner-only viewer |
| F5 | `f5-source-review` | **Live**: synthetic evidence packet (hash-chained), facilitator HSEEP rating | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F5-SOURCE-DISPLAY-01`; owner-only viewer |
| F6 | `f6-tabletop-briefing` | **Live**: facilitator hotwash and AAR, draft then final (final needs a Floor 5 review) | **Gated** (`not_provisioned`) | Open station | Same route from `SCR-F6-BRIEFING-DISPLAY-01`; owner-only viewer |
| B1 | `b1-systems-lab` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| F2 | `f2-issue-desk` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| F3 | `f3-assignment-desk` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
| F4 | `f4-listening-wall` | Not wired | Not wired | Card only | Owner-only sandbox screen app |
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

## The synthetic cohort exercise (F1 → F5 → F6)

Fictional data only, marked on every screen and refused without an explicit synthetic acknowledgement.

1. The owner creates the exercise for one active cohort (`POST /v1/hq/admin/exercises`; a `learning_hseep_exercises` row, `[SYNTHETIC]` title, `SIMULATION` mode, scenario `EU-HSEEP-SHELTER-WEATHER-V1`) and binds F1, F5 and F6 to it with that cohort.
2. **F1 check-in**: a cohort seat joins the roster (`learning_hseep_participants`, player) and opens a sandbox lab session with a `start` evidence event.
3. **F5 evidence review**: the participant submits a packet (two to five fictional sources, uncertainty, conclusion) as an `artifact` event on their hash-chained session. A facilitator rates it against the scenario's evaluation criteria (P/S/M/U, strength or area for improvement).
4. **F6 facilitator debrief**: hotwash notes and the AAR, saved as draft, then final. Finalizing needs at least one Floor 5 review. Participants read the AAR once it is final.

The F1 station's own sandbox scenario in the map (`EU-PSC-VITA-INTAKE-V1`) is unchanged; the exercise binding decides which session a check-in opens.

## Verification

- `scripts/test-hq-stations-db.sh`: the pending migration on a throwaway PostgreSQL 16 as the real API roles, applied twice, behaviour tests (consent required, take immutability, RLS for member, stranger, revoked and anon, binding checks), then rollback and re-apply.
- `scripts/e2e/hq-stations.e2e.mjs`: the real Worker handler and pages against that schema behind a real PostgREST, Auth and Storage doubles, Chromium with a fake microphone, phone viewport. Covers both entrances, the second device, every refusal, revocation through the owner controls, the exercise end to end, the audit rows, and `scrollWidth === clientWidth` at 390 px.
- `workers/mccluster/test/hq-stations.test.mjs`, `scripts/test/hq-stations.test.mjs`, `production/verify_hq_module_training_map.py`.

## Release blockers (owner decisions)

1. Apply the pending migration to Supabase `zmnhbrjyhxzhkxmhkexs` (production schema change; owner approval).
2. Deploy Worker `mccluster` with `workers/mccluster/src/hq/stations.js`, and publish `/hq/` with the site.
3. Decide whether station members (not only the house owner) may enter the 3D building viewer. Until then the 3D entrance is gated for participants and the scroll view is their way in.
4. Bind the booth to a real private project and the exercise to a real cohort, then switch them on.
