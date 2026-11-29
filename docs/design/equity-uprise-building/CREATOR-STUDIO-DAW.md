# Creator Studio DAW and Floor 4: the contract

**Status: on a review branch, not deployed.** The DAW is `claude/creator-studio-daw` (draft PR #894) plus its follow-up branch. It is stacked on #879 → #888 → #889 and the HQ audit fix #893 (see [HQ-BRANCH-HANDOFF.md](HQ-BRANCH-HANDOFF.md)). Nothing here is in production. Its migration is pending, the Worker routes are not deployed, and no participant is enrolled.

This is the web DAW. The native Prime Creator Suite (launcher, sequence view, production client, Studio checkpoint, #892) is a separate product lane and is not covered here.

## One project, many views

A Creator Studio project is one private record: `creator_studio_projects` and its members, from the HQ stations migration. The DAW reads it from one place and saves it to one place, `/v1/hq/studio/projects/<id>`. Every Floor 4 object opens a view of that same project, and so does Creator Studio (`creator.html?project=<id>&view=<view>`). The tracks, clips, takes and mixer are the same from every entrance.

| View | What it does |
| --- | --- |
| `record` | An armed vocal track, the consent statement and tick box, an explicit **Record**, take preview with Keep or Retry, import a beat. It also lists the project's takes, and each recorder can withdraw their own. |
| `arrange` | Clips on a snapped timeline: drag to move, drag the edges to trim, split, delete, undo and redo. |
| `mixer` | Level, pan, mute, solo, meters, 3-band EQ and a compressor per track, plus the master. **Export stereo WAV.** |
| `patterns`, `piano` | Step sequencer and piano roll over the session's first pattern. |
| `review` | Plays an exported master and takes timestamped notes. |
| `archive` | Saved session versions (reopen any of them), original takes, masters, stems and beats. |
| `brand` | Artwork upload, credits and the release request. |
| `setup` | What this browser can do, input devices and output latency. Borrowing gear is the separate hardware pilot. |

## Floor 4: anchor, station, view

Anchors are verified in `production/hq-interior-v2/source/asset-map.csv`. The screen pairings are inferred from screen positions and need the owner's confirmation (HQ-STATION-WIRING release blocker 5).

| Anchor | Station | Opens | 3D entry | App entry | Browser proof |
| --- | --- | --- | --- | --- | --- |
| 4.4 `VOCAL_RIG` | `f4-recording-room` | DAW `record`: armed vocal, explicit Record, withdrawal | Recording Room display `SCR-F4-RECORDING-MONITOR-01` | `creator.html?project=…&view=record` | proven (DAW and stations e2e) |
| 4.5 `EDIT_DESK` | `f4-edit-desk` | `arrange` and `mixer`. The edit desk owns the mixer; there is no mix-station anchor. | `SCR-F4-EDIT-DISPLAY-01` | `view=arrange` / `view=mixer` | proven |
| 4.1 `LISTENING_SEATING` | `f4-listening-wall` | `review`: mix playback and timestamped notes | `SCR-F4-DISPLAY-LISTEN` | `view=review` | proven |
| 4.2 `RELEASE_DISPLAY` | `f4-release-wall` | Published releases, then `listen.html` (public) | `SCR-F4-DISPLAY-ARCHIVE` | Music → Listen | proven |
| 4.3 `ARCHIVE_CABINET` | `f4-archive` | `archive`: versions, takes, stems, masters | `SCR-F4-GALLERY-FRAME-03` | `view=archive` | proven |
| 4.6 `WORKPOINT` | `f4-brand-desk` | `brand`: artwork and credits | none (no screen) | `view=brand` | credits proven; artwork upload not browser-tested |
| 4.7 `CHECKIN_KIOSK` | `f4-release-control` | House owner: approve or decline release requests. Publishing stays in Music review (`music-admin.html`). | `SCR-F4-FLOOR-CONTROL-01` | Music → Review | proven |
| 4.8 `GEAR_LOCKER` | `f4-gear-locker` | `setup` | none (no screen) | `view=setup` | proven |

`f4-screening-wall` (films) is still not wired. It shares anchor 4.2 with the Release Wall in the map, so the owner should confirm which station owns that anchor.

## Who may do what

The Worker decides every call; the page decides nothing.

- **Project member** (an active, unrevoked `creator_studio_project_members` row, checked by `studioMembership` on every request): open, save, record, import, export, note, credit and request a release. The station ID is navigation, never authorization.
- **The person who recorded a take**: withdraw consent for it (`POST …/takes/<take>/withdraw`). The house owner can also withdraw on request through the owner route.
- **House owner** (`requireHouseOwner`): bind and switch stations, grant and revoke members, approve or decline releases. Approval is not publishing.
- **Anyone**: the Release Wall's published list only, from `creator_tracks` with status `published`, the same rows Music lists.
- Signed out answers 401. A non-member or revoked member gets 403 with the account ID to give the owner. An archived project gets 403.

## Saving

- A save sends `{ base_version, session }`. The server writes version `base_version + 1` only if `base_version` is still the newest. Otherwise it answers 409 `stale_session`, and the editor keeps the unsaved edits until they reload.
- The client owns the session's detail. The server holds the limits: 64 tracks, 2,000 clips, 64 patterns, 900 KB, tempo 40–240, every clip on a track of the session, UUID sources.
- Every save is audited (`studio.session.saved`, with the session's SHA-256).

## Audio and privacy

- **The microphone** opens only when Record, Monitor or *List input devices* is pressed. The e2e counts `getUserMedia` calls on load and in setup and finds none.
- **Takes** need the project's recording consent (`hq-booth-test-take-v1`: version and statement digest must match). They upload to the private `creator-studio-takes` bucket through a one-time signed URL. Clips only point at them, so editing never touches an original.
- **Project files** (beats, stems, masters, artwork) go to the private `creator-studio-assets` bucket, are versioned per label and carry the client's SHA-256.
- **Playback** is always a short-lived signed link: two minutes for takes, five for assets. There is no direct or public bucket path, and storage paths never enter the audit ledger.
- **What the browser may keep.** The DAW keeps a take's decoded audio only while the server lists the take as `ready`:
  - **Play, Record, Place take and Export ask the server first**, refreshing the takes and files while unsaved edits stay. A take that is no longer ready is never fetched again, and its clips show as silent.
  - **Withdrawal**, by the recorder in the DAW or seen on any refresh, stops playback, drops the decoded audio, empties any player holding a signed link, and discards an export rendered from that take.
  - **Export** renders, asks again, and refuses to upload if a take in the mix was withdrawn meanwhile.
  - Async work that started before a withdrawal or loss of access never writes its result back (a generation counter).
  - **Losing access** (401, 403 or 404 on any refresh) disposes the page. Playback and monitoring stop, the recorder closes, buffers and object URLs are cleared, and the refusal replaces the private view. A later reload stays refused and never redraws the project. Leaving the page (`pagehide`) disposes it too.
  - **The site's one music player** (`MCC_MUSIC`) and any other page audio are paused before the DAW plays or records.
- **What withdrawal cannot do.** A signed URL issued before withdrawal can work until it expires, and bytes already downloaded or exported cannot be recalled. The take's file stays in the private bucket until the owner sets a retention rule.

## Releasing

1. A member exports a master and asks for a release (`release-requests`; one open request per project).
2. The house owner approves or declines at Release Control (`f4-release-control`). Approval publishes nothing.
3. Publishing is the existing Music review (`music_operator_review`), which checks the master's hash and writes the published `creator_tracks` row. The Release Wall and Music's Tracks view then list it.

## Data (pending)

`supabase/pending/20261129180000_creator_studio_daw_v1.sql` (rollback alongside) adds:

- `creator_studio_sessions`: versioned, immutable
- `creator_studio_assets`
- `creator_studio_review_notes`
- `creator_studio_credits`
- `creator_studio_release_requests`
- `creator_studio_projects.artwork_asset_id`
- the private `creator-studio-assets` bucket

All of it has RLS for members. It needs only the stations file. The stack applies stations → free lab → DAW, which is sections 23, 24 and 25 of `supabase/pending/PROMOTION-ORDER.md`. Each step needs the owner's approval.

## Code

- `js/creator-daw/session.mjs`: pure model, undo/redo, trim, split, snap, the WAV encoder.
- `engine.mjs`: Web Audio.
- `daw.mjs`: the UI and the privacy rules above.
- `creator-entry.mjs`: the Creator Studio entry.
- `css/creator-daw.css`.
- `workers/mccluster/src/hq/studio.js`: the routes.
- `js/hq/hq-station.mjs`: mounts the DAW for every bound Floor 4 project station.

## Verification

| Proof | Covers |
| --- | --- |
| `scripts/test/creator-daw.test.mjs`, `workers/mccluster/test/hq-studio.test.mjs` | The model, the WAV format, route contracts and mobile CSS, refusals, stale versions, asset types, owner-only release control |
| `scripts/test-hq-free-lab-db.sh` | All three pending files on PostgreSQL 16: behaviour, rollback in reverse order, re-apply |
| `scripts/e2e/creator-daw.e2e.mjs` (13 checks) | The whole flow through the funnel staging stack, plus withdrawal in the DAW (confirm and cancel; playback stops; no new link; silent clip; export without it) and revoked-while-open disposal |
| `scripts/e2e/hq-stations.e2e.mjs` (26 checks) | The booth, second device, listening wall, withdrawal and revocation, now driven through the DAW, behind a real PostgREST 12 with RLS |

Auth and Storage are doubles, the microphone is Chromium's fake device, and publishing uses a stand-in for `music_operator_review`. None of this proves real devices, real Supabase, real Stripe or production.

## Known gaps

- **Consent scope (owner decision).** `hq-booth-test-take-v1` covers a private test take that is not published, shared or used for training. A master made from takes, and its release, has no consent or withdrawal lineage to those takes. Owner review alone is not enough authority to publish a take-derived master. Decide the consent wording and version for releasable work, and the retention and release rule for masters derived from a withdrawn take. Until then, the release path should stay with synthetic or owner-made material.
- **Derived masters.** A master exported before a withdrawal stays in the project archive. The DAW discards only its own local copy.
- **Listening wall scope (owner decision).** The DAW's tabs are reachable from every Floor 4 station, so a member at the listening wall can switch to Record. Membership is the boundary, and the station-level `listen_only` refusal still holds for the station API. Decide whether the wall should lock the DAW to review.
- **Not built yet:**
  - The 3D microphone mesh is not a click target; the Recording Room display beside it is the 3D entry. The 3D viewer is owner-only.
  - No latency compensation and no comping. A take that would overlap goes on its own track.
  - Only the stereo master exports; there is no per-track stem export.
  - Artwork upload has no browser e2e.
  - There is no real-microphone, hardware-latency or performance acceptance.
- **Retention.** The old station recorder panel (`renderStudio` in `js/hq/hq-station.mjs`) is no longer reached for bound projects, because the server always sends a DAW view. It is kept for now; removing it is a follow-up.
- **Inherited from #889.** The real Stripe test-mode checkout proof is still outstanding.
