# Core job lifecycle timing: disposable prototype only

Do not run this SQL in production. These files are deliberately outside Supabase migrations and promotion order. No runner, Worker, table, grant, or API used by production has been changed.

## Source audit at main 9566aabf

- `core/src/supabase.mjs`: claims queued work and writes a unique lease; renews `locked_at` via heartbeat; checkpoints input without changing status; completes or retries/fails the lease; recovers stale locks; quarantines unsupported jobs directly from queued to failed. Enqueue uses insert or insert-on-conflict. A timestamp on `locked_at` is not execution start.
- `core/src/objective-dag-store.mjs`: adds jobs and handles preflight. Waiting returns a claim to queued and failed prerequisites mark it failed; both refund the scheduler attempt count without executing. A scheduler attempt number can repeat. `core/src/runner.mjs` enters the executor only after this preflight. Success output already has contract-specific completion evidence; failures and stale recovery do not have equivalent execution boundaries.
- Other known writes: Worker AI build/router/objectives, comms and news, Supabase music-access, SQL lead-scoring/resident-turn/actor participation all enqueue; Core weather seed can delete aged completed weather snapshots. Ontology already observes updates without changing queue status. Public Workload and other existing readers stay untouched.
- The audit is limited to versioned writers, not deployed host processes, DB triggers/cron inventories or operator SQL. Before promotion, reconcile every live writer and reject static/reused lease identifiers, org mutations, unknown terminal transitions, and unobserved executor paths. A premature trigger on the real queue could interfere with scheduling; load, hot-row lock contention, transaction failure and staged fallback still need validation under the deployed versions.

## What the prototype records

An opaque, private attempt ID for each unique lease; lease claim and close times; explicit executor starts and ends only after exact active lease and workspace validation; first observed terminal transition and status. Closing a stale lease does not reconstruct when an executor stopped. No existing job or attempt is backfilled, and a job already running at installation does not gain an invented attempt. If a known terminal job is manually requeued, the first terminal stays historical; the prototype does not infer a new overall-job lifecycle policy from that transition.

For later integration, guard the two authorized execution-boundary calls immediately before and after the actual executor; do not place them at claim/preflight. Keep the hook staging-only until its sequencing, fallback policy and atomic finish semantics are approved. Definer functions use fixed search paths; telemetry tables have enabled RLS and no browser or service-role direct access. The hook returns only the opaque ID to the service role; it checks exact tenant, row and lease and never returns the lease. The staging ledger stores only a one-way SHA-256 lookup digest of the existing lease; the proof uses fake lease labels. Before promotion, confirm live lease entropy, match existing deletion/retention policy, and test multiple DB connections and stale/race cases. No browser-visible receipt is implemented.

## Read compatibility

**Do not add a public job-level started_at/finished_at pair as a drop-in for #883.** Queue wait is creation to *proven* first executor start. Time spent on a retry backoff is not execution. Active elapsed is for the current proven executor interval. Report either summed known intervals with an explicitly partial label, or complete summed runtime only when every applicable interval is proven. Total wall time (creation to terminal transition) is distinct from both. A historical preinstall claim or a missing end is unknown, not zero. Any future adapter must preserve this naming and account for sources and authorization before serving it.

## Reproduce

Use Node and an approved PGlite distribution. From repo root, run `MCCLUSTER_PGLITE_ENTRY=/absolute/path/to/@electric-sql/pglite/dist/index.js node scripts/staging/ops-job-lifecycle/prove.mjs` (or use an installed package without the environment variable). It creates a fresh in-memory PostgreSQL instance and uses the canonical migration’s queue table definition. It does not read connection strings.

Passed on PGlite 0.5.17 / PostgreSQL 18.7: install guard, claim differentiation, DAG refund, heartbeat ignored, exact lease and tenant, idempotent boundaries, retry/backoff separation, stale closure with unknown execution stop, terminal states, legacy unknown, role denial, rollback, and re-apply. Nine existing lease fencing, queue contract and checkpoint tests also passed. No live runner or cross-connection PostgreSQL race proof is asserted.
