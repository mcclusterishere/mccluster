# Site Zero owner status: milestones, jobs and artifacts through the existing owner contract

Status: **design note; no code.** The contract below exists in Core on `main`, but its data is not applied and one read
is missing, so no read-only proof was built yet (see "What is missing").

Site Zero (`assets/3d/prim3-site0/`, `_unfinished/site0-game/`) stays its own experience under its own contract
(`assets/3d/prim3-site0/AGENTS.md`). This note adds nothing to its geometry, gameplay or levels, and nothing here
belongs in the Equity Uprise walkthrough: that walkthrough is a visitor experience with no owner controls.

## The owner contract to reuse

The same route the Control Room already uses: the signed-in house owner calls Core tools through
`POST https://api.mccluster.org/v1/core/mcp`. The edge stamps the actor; Core and the database check it. No new
backend, no second auth, no direct table reads from the browser.

| Site Zero shows | Read through | Today |
| --- | --- | --- |
| **Milestones**: where Site Zero work stands, what was decided, done, verified or blocked, and the next step | `core.workstream.list` with one workstream id per Site Zero line of work (for example `site-zero-level-b1`); its events of kind `done`, `verified`, `blocker`/`unblocked` and `decision` are the milestones; `next` is the next step | Tool on `main`; SQL `supabase/migrations/20261124164529_ai_context_workstreams_v1.sql` is **pending** (503 `WORKSTREAMS_NOT_APPLIED`) |
| **Jobs**: renders and other production work, with status, worker, engine and logs | `core.production.job.get` per job id | Tool on `main`; SQL `supabase/pending/production_pipeline_v1.sql` is **pending** |
| **Artifacts**: what a job produced | `core.production.artifact.get` by job id or artifact id | Same pending SQL |
| Project context: shots, assets and consents | `core.production.project.get` with a `site-zero` production project | Same pending SQL |

Experiment results that belong to Site Zero can also be linked as R&D records (`core.rnd.list`, branch
`hitman/rnd-tracker`), which already link to workstreams by key.

## What a Site Zero owner view would do (read-only)

1. Only when the signed-in account owns the house workspace (the same check the Control Room makes) does it call
   anything. Others see "Owner only".
2. It reads `core.workstream.list` for the Site Zero workstream ids and shows each as a milestone row: status
   (active, blocked, done, parked), the latest `done`/`verified`/`blocker` events with their evidence, and the next step.
3. It reads the `site-zero` production project, then each job with `core.production.job.get` and its outputs with
   `core.production.artifact.get`. Artifacts are shown as links or names only, never inlined media.
4. It writes nothing: no `checkpoint`, `submit`, `cancel` or `upsert` call exists in the view. Owner actions stay in the
   Control Room.
5. Each source says plainly when it is unavailable (503 not applied, 403 not owner), never an empty success.

## What is missing before a proof makes sense

- **Apply the data (owner approval):** `ai_context_workstreams_v1` and `production_pipeline_v1` on canonical Supabase.
- **One read the contract lacks:** listing a project's jobs. `core.production.job.get` and `artifact.get` need a job id,
  and nothing read-only returns the ids for a project. The production store already has `listJobs`
  (`core/src/production/store.mjs`); a read-only `core.production.job.list {project_id, kind?, limit}` with the same
  authorization as `project.get` would close it. Until then a view could only show jobs whose ids are recorded
  elsewhere (for example in workstream events).
- **Owner-only vs member reads:** production reads are allowed to the org owner *or a project member*; workstreams
  above `internal` need the owner. A Site Zero owner view should keep the owner check in the page and treat a member's
  access to production reads as a separate decision.

Once those exist, the proof is small: one read-only module plus the same local preview pattern used for R&D
(`scripts/staging/rnd-preview.mjs`: real Core tools over the pending SQL in a disposable PGlite database, fixture
identities labeled).
