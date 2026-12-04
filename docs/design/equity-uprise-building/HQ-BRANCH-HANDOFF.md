# Handoff: Equity Uprise HQ branches (2026-11-29)

Read the root `AGENTS.md` first. This page is the map of the open HQ branches, so that nothing is merged twice and nothing is lost.

## The stack: one line, no forks

Each branch contains the one below it. Merge from the bottom up; never merge a higher branch first, and never cherry-pick between them.

| Order | Branch | PR | Head | What it adds |
| --- | --- | --- | --- | --- |
| 0 | `main` | | | It is 1 commit ahead of #879's head: merge main into #879 before landing it |
| 1 | `claude/project-thread-cl0q8u` | [#879](https://github.com/mcclusterishere/mccluster/pull/879) | `8df7f7032` | HQ stations: one route per station, the F4 booth (private project + consented takes), the synthetic F1→F5→F6 exercise, live captures for `/hq/` |
| 2 | `claude/hq-stations-next` | [#888](https://github.com/mcclusterishere/mccluster/pull/888) | `100f5c5e2` | Take consent withdrawal, the F4 listening wall (playback), fresh directory, accessible status lines |
| 3 | `claude/hq-funnel-lab-pilot` | [#889](https://github.com/mcclusterishere/mccluster/pull/889) | `1c1757643` | Tour on `/hq/`, free machine-diagnosis lab, cohort pilot booking, quote and payment gates, owner and facilitator operations, funnel events, staging harness |
| 4 | `claude/creator-studio-daw` | [#894](https://github.com/mcclusterishere/mccluster/pull/894) (+ follow-up `claude/project-thread-23l2fq`, which merges #893) | `dff6e22bf` | The Creator Studio DAW and all of Floor 4 wired to Music and Creator Studio |

Separate and independent, not in this stack: `claude/equity-uprise-hq-rebuild-zoz1v7` (the Blender interior set, renders and handoff). It shares no files with the stack except the generated building index, so merge it on its own. When both land, regenerate `docs/design/equity-uprise-building/BUILDING-FILE-INDEX.json` with `python3 docs/design/equity-uprise-building/production/audit_building_context.py --write`; don't hand-merge that file.

**How to land (owner approval for each merge and deploy):**
1. Merge `main` into #879, then land #879.
2. Retarget #888 to `main`, land it. Then #889, then #4, each retargeted to `main` after the one below it lands.
3. If a conflict appears, it will be in generated files only. Regenerate them, never hand-merge:
   - `BUILDING-FILE-INDEX.json`: `audit_building_context.py --write`
   - `production/generated/*-report.json`: the three `verify_equity_uprise_*.py` gates
   - `supabase/pending/live-callers.json`: keep the union of entries
4. Pending migrations apply in this order on `zmnhbrjyhxzhkxmhkexs`, only on the owner's approval:
   1. `20261128190000_hq_stations_creator_studio_projects_v1.sql`
   2. `20261129120000_hq_free_lab_pilot_v1.sql`
   3. `20261129180000_creator_studio_daw_v1.sql`

   Then deploy Worker `mccluster`.

## Branch 4 (this commit): the Creator Studio DAW and Floor 4

**Built and proven:** `scripts/e2e/creator-daw.e2e.mjs` passes 11/11 in local staging.
- **The exact flow:** enter by the F4 microphone, import a beat, record two takes (and retry one), place and trim a take at the edit desk, mix, save, reopen through Creator Studio, export a stereo WAV and play it back.
- **Permissions:** signed-out, non-member and revoked-member checks from both entrances.
- **Private audio:** takes and masters only through signed links; no direct bucket read.
- **Stale-save refusal and reload.**
- **Floor 4 objects:** the review note, archive, brand and setup views.
- **Release path:** owner approval, then the Release Wall, then Music's Tracks view.

**Files:**
- `js/creator-daw/`:
  - `session.mjs`: pure model, undo/redo, trim, split, snap, WAV encoder.
  - `engine.mjs`: Web Audio chains with EQ, compressor, pan and meters; metronome, count-in, recording, monitoring, offline render.
  - `daw.mjs`: the UI.
  - `creator-entry.mjs`: the Creator Studio entry.
- `css/creator-daw.css`
- `workers/mccluster/src/hq/studio.js`: the `/v1/hq/studio/*` routes. `hq/common.js` holds the helpers shared by the HQ route modules.
- `supabase/pending/20261129180000_creator_studio_daw_v1.sql`, its rollback, and `supabase/tests/creator_studio_daw.{behaviour,stub}.sql`
- Tests: `scripts/test/creator-daw.test.mjs`, `workers/mccluster/test/hq-studio.test.mjs`
- The map gains six F4 stations, and its verifier knows them.
- Pages changed:
  - `listen.html` and `js/listen.js` list published creator releases.
  - `creator.html` adds the projects list and the DAW mount.
  - `hq/station.html` and `js/hq/hq-station.mjs` mount the DAW and the release views.

**Per-anchor status (anchors verified in `hq-interior-v2/source/asset-map.csv`; screen pairings inferred from screen positions):**

| Anchor | Station | Opens | 3D entry | App entry | Status |
| --- | --- | --- | --- | --- | --- |
| 4.4 VOCAL_RIG | `f4-recording-room` | DAW record view, armed vocal, explicit Record | Recording Room display | `creator.html?project=…&view=record` | proven |
| 4.5 EDIT_DESK | `f4-edit-desk` | Arrangement + mixer (the edit desk owns the mixer; there is no mix-station anchor) | `SCR-F4-EDIT-DISPLAY-01` | `view=arrange` / `view=mixer` | proven |
| 4.1 LISTENING_SEATING | `f4-listening-wall` | Mix playback + timestamped review | `SCR-F4-DISPLAY-LISTEN` | `view=review` | proven |
| 4.2 RELEASE_DISPLAY | `f4-release-wall` | Published releases → `listen.html` | `SCR-F4-DISPLAY-ARCHIVE` | Music → Listen | proven |
| 4.3 ARCHIVE_CABINET | `f4-archive` | Versioned sessions, takes, stems and masters | `SCR-F4-GALLERY-FRAME-03` | `view=archive` | proven |
| 4.6 WORKPOINT | `f4-brand-desk` | Artwork + credits | none (no screen) | `view=brand` | credits proven; artwork upload not e2e-tested |
| 4.7 CHECKIN_KIOSK | `f4-release-control` | Owner approval; publishing stays in Music review (`music-admin.html`) | `SCR-F4-FLOOR-CONTROL-01` | Music → Review | proven |
| 4.8 GEAR_LOCKER | `f4-gear-locker` | Device/feature setup (the hardware pilot gate is separate) | none (no screen) | `view=setup` | proven |

**Status of branch 4 (2026-11-29).** Draft PR [#894](https://github.com/mcclusterishere/mccluster/pull/894) is the DAW PR, with base `claude/hq-funnel-lab-pilot`. Its follow-up branch, `claude/project-thread-23l2fq`, is a draft PR stacked on #894. It does four things:
- It merges the HQ audit fix [#893](https://github.com/mcclusterishere/mccluster/pull/893), which brings in the withdrawal fix, the synthetic staging key and the stack-base CI gates.
- It fixes the privacy blockers that #894 reproduced: there was no withdrawal in the DAW, withdrawn audio stayed cached and replayable, export used it, and a revoked reload redrew the project.
- It moves the stations e2e onto the DAW.
- It writes the contract [CREATOR-STUDIO-DAW.md](CREATOR-STUDIO-DAW.md), the Floor 4 rows in [HQ-STATION-WIRING.md](HQ-STATION-WIRING.md) and PROMOTION-ORDER section 25.

The receipts and the known gaps are in that PR and in the contract. The known gaps are:
- the consent scope for take-derived masters;
- the listening wall can reach the Record tab;
- the mic mesh is not a click target;
- there is no latency compensation, comping or stem export;
- artwork upload has no browser e2e;
- publishing uses a Music review stand-in;
- the real Stripe test-mode proof is still owed by #889.

**Staging:**

```
PGHOST=127.0.0.1 PGPORT=5497 PGUSER=postgres HQ_STAGING_PG=<dir with node_modules/pg> node scripts/staging/hq-funnel/serve.mjs
```

Then open `http://127.0.0.1:4180/__staging/`. Postgres 16 is at `/usr/lib/postgresql/16/bin`; this cloud container used `/var/tmp/hqpg` on port 5497. The e2e scripts need Playwright's preinstalled Chromium (`NODE_PATH=$(npm root -g)`).
