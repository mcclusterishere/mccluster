# Ontology refresh: incremental, hourly, owner-triggerable

Status: **staged**. The SQL is in `supabase/pending/` and is not applied in
production. It needs ontology v2 (`20261125010000_ops_ontology_graph_v2.sql`)
applied first; the migration refuses to run without it.

## What runs

| Piece | Where |
| --- | --- |
| State and run log | `private.ops_ontology_refresh_state`, `private.ops_ontology_refresh_runs` |
| Change detector | `private.ops_ontology_refresh_input_cursor(org)`: md5 fingerprint of v2 object keys, property hashes and links, plus `max(observed_at)` as the watermark |
| Refresh entry point | `public.ops_ontology_refresh_incremental_service(p_org, p_trigger, p_force, p_job_id)` (service role only) |
| Status | `public.ops_ontology_refresh_status_service(p_org)`: state without the fingerprint, last 24 runs |
| Core job | `ontology_refresh` in `core/src/runner.mjs`, executor `core/src/executors/ontology-refresh.mjs` |
| Hourly seed | `core/src/seed-ontology-refresh.mjs`, `core/systemd/mccluster-core-ontology-refresh.{service,timer}` |
| Owner trigger | `GET/POST /v1/ai/ontology-refresh` on Worker `mccluster` (house-org owner only) |

## Rules

- **One job, not a fan-out.** Nothing else in Core enqueues a refresh. The hourly
  timer seeds at most one `ontology_refresh` job per org, with a job id derived
  from the hour slot, and skips when one is already pending.
- **Coalescing.** Any number of edits between runs collapse into one refresh,
  because the run compares the input fingerprint, not a change feed. An unchanged
  fingerprint records `unchanged` and writes no lineage.
- **Concurrency.** `pg_try_advisory_xact_lock` per org. A second trigger while one
  holds the lock returns `busy` immediately and is logged; it does not queue.
  A manual POST while a job is pending returns the pending job (`coalesced`).
- **Failure and resume.** The v2 refresh runs in a sub-transaction. On error the
  cursor does not advance, `consecutive_failures` and `last_error` are recorded,
  the run is `failed`, and the Core job throws so the queue retries. The next run
  sees the same un-applied fingerprint and applies it.
- **Force.** Only a manual trigger may force a refresh of unchanged input.
- **Runtime and lag.** Each run records `runtime_ms` and `lag_seconds`.
  `lag_basis = observed_at` when a pending input row carries a newer
  `observed_at` than the last apply; otherwise `last_check` (time since the last
  check, an upper bound when inputs have no timestamps).

## Promotion (owner)

1. Apply ontology v2, then this migration, through the normal migration path.
2. Add `mccluster-core-ontology-refresh.timer` to the timer list in
   `scripts/deploy-ovh-core.sh` and promote through `deploy/ovh-production`.
3. Rollback: `20261129020000_ops_ontology_refresh_incremental_v1.rollback.sql`,
   then disable the timer. The job type stays harmless without the RPC (the
   Worker reports `provisioned: false`).

## Proof

`scripts/db/test-ontology-refresh-incremental.sh` (disposable PostgreSQL 16),
`core/test/ontology-refresh.test.mjs`, `workers/mccluster/test/ai-ontology-refresh.test.mjs`.
