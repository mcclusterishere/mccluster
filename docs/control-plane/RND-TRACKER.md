# Research & Development tracker (Control › System › Research & Development)

Owner only. One record per experiment or feature, from idea through implementation and release.

## Where it lives

| Piece | Path |
| --- | --- |
| Storage (pending, not applied) | `supabase/pending/ai_context_rnd_records_v1.sql`, rollback `ai_context_rnd_records_v1.rollback.sql` |
| Core tools | `core.rnd.list`, `core.rnd.upsert` in `core/src/tools/rnd.mjs`, registered in `core/src/tools/control.mjs` |
| Control Room | NAV leaf `#system:rnd` (`js/control-room/nav.js`), module `js/control-room/rnd.js`, styles `css/control-rnd.css` |
| Documented seed records | `docs/control-plane/rnd/seed-records.json` |
| Proofs | `scripts/ai-context-rnd-records-sql-check.mjs` (SQL, PGlite), `core/test/rnd-records.test.mjs` (Core), `scripts/test/rnd-preview.test.mjs` (end to end) |
| Local preview | `scripts/staging/rnd-preview.mjs` (fixture identities, disposable PGlite) |

## Why it extends workstreams

The audit found three neighbours. `public.ai_experiments` is A/B arms for AI calls (voice, model, effort);
`public.experience_experiments` is product and research experiments on site surfaces with allocation and
consent; Control › Create › Projects is creative campaigns. None tracks an engineering experiment from idea to
release. `ai_context.workstreams` (`20261124164529_ai_context_workstreams_v1.sql`) already says where a line of
work stands (branch, head commit, pull request, next step) with credential and transcript refusal and database
owner verification, so R&D records extend it: same private schema, same helpers, same service-role-only entry
points, an optional link to a workstream by key, nothing copied.

## Record

`id`, `title`, `hypothesis`, `owner_device`, `branch`, `commit`, `workstream`, `test_procedure`,
`expected_result`, `observed_result`, `result_status`, `evidence[] {label, ref}`, `decision`, `next_step`,
`implementation_status`, `release_status`, `fixture`, `sensitivity`.

- **Result** (`idea · pending · running · verified · failed · inconclusive`) is what the test showed.
- **Implementation** (`not_started · prototype · in_progress · implemented · abandoned`) and **Release**
  (`not_released · preview · staging · released · rolled_back`) say whether the feature shipped. They are never
  derived from each other: a verified result can stay unreleased, and a released feature can record a failed
  later experiment.
- The database requires an observed result and at least one evidence reference for `verified` or `failed`, and
  `implemented` before `preview`, `staging` or `released`.
- Evidence is a reference only: `https://…`, `repo:`, `commit:`, `pr:`, `doc:`, `receipt:` or `test:`. Text and
  evidence refuse credentials, transcripts and private filesystem paths. Never put photos, facial coordinates,
  voice samples or file locations in a record.
- `fixture: true` marks fixture data; the module shows it with a "Fixture data" label.

## Permissions

Owner of the house organization only, three times: the module asks nothing unless the account owns the house
workspace; `core.rnd.*` refuses any actor that is not the authenticated owner (403 `RND_OWNER_REQUIRED`); the
database refuses (42501) any actor that is not an owner member in `public.org_members`. Agents and services cannot
read or write records. No table grant exists for `anon`, `authenticated` or `service_role`.

## Applying (owner approval required)

1. `ai_context_workstreams_v1` must be applied first (the file guards on it).
2. Prove on a disposable database: `PGLITE_MODULE_PATH=… node scripts/ai-context-rnd-records-sql-check.mjs`.
3. Apply `supabase/pending/ai_context_rnd_records_v1.sql` to canonical Supabase only with explicit owner approval.
4. Load the documented records with `core.rnd.upsert` as the owner (the preview does this from the seed file).

Until applied, `core.rnd.*` answers 503 `RND_NOT_APPLIED`, never an empty list.

## Local media pipeline benchmarks

`scripts/production/pipeline_bench.py` takes one named, bounded test stage: `encode` (H.264 CRF 23 vs 28) or `x5-stitch` (seam optical flow off vs on). No arbitrary shell commands or recursive imports. On either Mac run the local launcher with no arguments for the deterministic synthetic encode check, or pass `encode --reverse` to invert the run order. For actual media provide the exact local `--source` and `--approved-root`; source reads are capped at 128 MiB and 12 seconds (1 second for this stitch pilot). X5 requires the pinned local stitch and ffprobe executables.

Each arm checks that video can be decoded and records elapsed milliseconds, direct process peak memory, output bytes and SHA-256. Encodes also measure SSIM against the same input. For the stitch, successful decode and timing do not prove seam quality; that's a separate visual A/B gate. No preset is promoted automatically. The synthetic input key is a decoded-pixel hash so both Macs can compare the same clip.

The owner can choose **Import benchmark summary** in System › Research & Development. Select only `benchmark-summary.json` (not a log, output video, or a source file); the browser validates and populates a local draft. Review it and press **Create** to save through the existing owner-only action. It never saves on file selection, does not include source/output checksums or raw logs in the saved record, and preserves the synthetic fixture flag. This is not automatic central dispatch, background uploads, or a new authority. The R&D branch and its pending migration must be reviewed and released before this path appears in the production app.
