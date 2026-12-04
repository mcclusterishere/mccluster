# Owner workspace schema and Yield v3: the conflict, before anyone picks one for production

Written 2026-11-30 on Prime, from the two pending files on this branch and from runs on disposable
local databases. Nothing here was applied to production, and nothing here recommends applying either
file. It records what is known so the choice can be made on facts.

## The two proposals

Both replace the same function, `public.compute_claim_task`, which every worker calls to take a job.

| | Yield v3 | Owner workspace v1 |
|---|---|---|
| File | `supabase/pending/compute_claim_task_yield_v3.sql` (+ rollback) | `supabase/pending/compute_owner_enrollment_v1.sql` then `supabase/pending/compute_owner_workspace_v1.sql` (+ rollbacks) |
| On `origin/main` (251dde77b) | yes | no: only on the owner-AI line (#821 / #869 and this branch) |
| What it does to the claim | adds a fifth argument, `p_yield_seconds` (0 to 300), and drops the four-argument signature in the same transaction; a CPU node can leave fresh work to a live GPU node | adds `compute_claim_task_v4`, the scheduler that understands owner routing, exact-target selection, pairs and cleanup, and turns the four-argument `compute_claim_task` into a one-line wrapper around it |
| Other objects | none | 13 functions (`ops_ai_submit_workspace_turn`, `ops_ai_stop_workspace_turn`, `compute_reserve_pair`, `compute_owner_workspace_status` and the rest), columns on `ops_compute_nodes`, the pair tables, and the enrollment table and `compute_enroll_once` from the enrollment file |
| Who calls it | `core/src/compute/store.mjs` `claimLease`, only when a node asks to yield (`MCCLUSTER_NODE_YIELD_TO_GPU_MS`, off by default); on PostgREST 404 it retries without the argument | the same `claimLease`, which calls `compute_claim_task_v4` when `CORE_OWNER_AI_WORKSPACE_ENABLED=1` (store.mjs line 97) and never sends `p_yield_seconds` on that path |
| Needed by | nothing shipped; an optimisation | Ask McCluster's worker picker, Core job cards, Stop, device enrollment and the desktop chat bridge. The redesigned owner chat does not work without it |

## Why they cannot both be installed

Each file refuses the other, on purpose, with SQLSTATE 55000 and nothing changed:

- `compute_owner_workspace_v1.sql` lines 26-27: if `compute_claim_task(text,text[],text[],integer,integer)`
  exists (Yield v3's five-argument signature), it raises
  `COMPUTE_WORKSPACE_YIELD_CONFLICT: roll back the reviewed yield proposal before workspace`.
- `compute_claim_task_yield_v3.sql` lines 46-52: if `compute_owner_workspace_status()` or any other
  workspace object exists, it raises
  `COMPUTE_WORKSPACE_YIELD_CONFLICT: workspace and legacy yield schedulers cannot overwrite each other`.
  Its rollback carries the same guard.
- Both also check that the claim function they are about to replace is byte-for-byte one of the
  reviewed versions (`COMPUTE_BASELINE_CHANGED` otherwise), so neither can be layered over a hand edit.

The guards are the visible part. The reason underneath is that the two bodies are different schedulers
with different admission rules: Yield v3's body knows nothing about exact-target routing, pair
reservations or `pair_cleanup_required`, and the workspace scheduler has no yield window. Installing
one over the other would silently drop the first one's rules. `supabase/pending/PROMOTION-ORDER.md`
section 11 already calls the pair "an unsupported combination".

The same split shows in Git. A trial merge of this line with current main conflicts in
`core/src/compute/lease-runtime.mjs`, `node-agent.mjs`, `ollama-adapter.mjs`, `protocol.mjs`,
`core/src/tools/control.mjs` and in `supabase/pending/PROMOTION-ORDER.md` and `README.md`. That merge
has not been done; the Core files belong to the OVH lane.

## What was run, and where

All on Prime, on disposable in-process databases (PGlite 0.5.17), never against a server:

| Check | Result |
|---|---|
| `scripts/owner-device-sql-check.mjs` (enrollment) | 37 assertions, pass |
| `scripts/owner-workspace-sql-check.mjs` (workspace on the reviewed base, legacy lease suite included) | 101 assertions, pass |
| `scripts/compute-lease-yield-sql-check.mjs` (Yield v3 apply, behaviour, rollback, re-apply) | pass |
| Local staging (`scripts/owner-workspace-staging.mjs`): real Core, real SQL with the workspace schema, signed fixture workers | owner chat, exact-target jobs, Stop on a queued job and member denial all exercised, from the browser and from the EquityNet desktop app in staging mode |

Not run: the two files against each other. The mutual refusal above is read from the SQL, not
executed. Neither check script asserts it, so a test that applies each file over the other and expects
55000 is the first thing to add before either is proposed.

Not known from here: what production holds today. `PROMOTION-ORDER.md` says Yield v3 was "never
applied" as of its writing and the workspace files are not on main. Production was not read in this
session; read `pg_proc` for `compute_claim_task` there before deciding anything.

## The choices, without a recommendation yet

1. **Workspace only.** Promote enrollment then workspace; withdraw Yield v3. The owner chat works.
   CPU-yields-to-GPU does not exist until it is rebuilt inside `compute_claim_task_v4`.
2. **Yield only.** The owner chat's worker picker, job cards and desktop bridge stay staging-only.
3. **One scheduler with both.** Add the yield window to `compute_claim_task_v4` (a new reviewed
   version of the workspace file), retire the standalone Yield v3 file, and keep the five-argument
   call working for nodes that already send it. This is new SQL that does not exist yet; it needs
   its own behaviour tests, a rollback, and the two existing suites run against it.

What a recommendation needs first:

- the mutual-refusal test described above;
- production's current `compute_claim_task` signature and body hash, read-only;
- whether any production node sets `MCCLUSTER_NODE_YIELD_TO_GPU_MS` (if none does, option 1 loses
  nothing that is in use);
- the OVH lane's reconciliation of the five conflicting Core files, since the scheduler the gateway
  calls has to match the one the database has;
- a real two-device run: the workspace suite reports `physical_hardware_verified: false`, and staging
  here used fixture workers only.

## Resolution (Choice 3 implemented: one unified scheduler)

Resolved cleanly after merging `origin/main` into `prime/owner-backend-redesign`:

- **`supabase/pending/compute_owner_workspace_v1.sql`**: `public.compute_claim_task_v4` and its unambiguous 5-argument `public.compute_claim_task(..., p_yield_seconds integer default 0)` wrapper now enforce **both** owner routing / pair reservations / cleanup holds **and** CPU-to-GPU yield (`p_yield_seconds` clamped `0..300`, returning `yield_seconds` and `task.priority`). Preflight accepts either canonical v2 or standalone Yield v3 (`77c49d0d...`) as valid upgrade baselines and removes `COMPUTE_WORKSPACE_YIELD_CONFLICT` from the forward workspace migration.
- **`supabase/pending/compute_owner_workspace_v1.rollback.sql`**: verifies the unified wrapper and `compute_claim_task_v4(text,text[],text[],integer,integer)` before dropping them and restoring exact canonical v2 (`f58ca22a...`) with original privileges (still refuses to clobber standalone Yield v3 if workspace was never installed).
- **`supabase/pending/compute_claim_task_yield_v3.sql` & `.rollback.sql`**: keep `COMPUTE_WORKSPACE_YIELD_CONFLICT` guards against both 4- and 5-argument `compute_claim_task_v4` so the standalone legacy yield script never strips owner pinning or pair reservations from an already unified database.
- **`core/src/compute/store.mjs`**: `claimLease` forwards `p_yield_seconds` when `yieldSeconds > 0` for both `compute_claim_task_v4` (when `CORE_OWNER_AI_WORKSPACE_ENABLED=1`) and `compute_claim_task`, with the same `PGRST202` retry fallback.

Still requires owner approval before applying pending SQL to production or enabling `CORE_OWNER_AI_WORKSPACE_ENABLED=1`.
