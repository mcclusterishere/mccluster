# Backend staged deliverables (2026-11-29)

The five open questions from the target backend design, turned into staged work.
Nothing here is applied in production, deployed, imported, billed or deleted.
Planes are unchanged: Supabase is the only durable store, Worker `mccluster` is
public ingress, OVH Core executes, GitHub promotes.

| # | Deliverable | State | Proof (disposable PostgreSQL 16 unless noted) |
| --- | --- | --- | --- |
| 1 | Claude export dry-run adapter (`core/src/context/claude-export-adapter.mjs`, CLI `core/src/claude-export-dry-run.mjs`) | Staged. Dry run only: the CLI refuses `--send` and `--all` and caps a selection at 25 conversations | `core/test/claude-export-adapter.test.mjs`; `scripts/db/test-claude-export-replay.mjs` (duplicate replay, provenance, redaction in stored rows, tenant isolation, atomic failure and retry, drift guard on `context-ingest`) |
| 2 | Incremental ontology refresh ([contract](ONTOLOGY-REFRESH-INCREMENTAL.md)) | Pending SQL, Core job, Worker owner trigger. Needs ontology v2 applied first; timer not in the deploy list yet | `scripts/db/test-ontology-refresh-incremental.sh`; `core/test/ontology-refresh.test.mjs`; `workers/mccluster/test/ai-ontology-refresh.test.mjs` |
| 3 | Unlinked people classification (`scripts/identity/unlinked-people-report.sql`) | Read-only report, run by the owner in a read-only transaction. Returns truncated ids, flags and counts only | Run live read-only; results reported in the project thread, not committed |
| 4 | Developer credits metering | Proven in a capped staging run with zero billing. Found a bug: a released (failed) request cannot settle, so its credits stay debited. Fix pending: `supabase/pending/20261129030000_api_usage_release_settlement_v1.sql` | `scripts/db/test-api-metering-staging.mjs` (reproduces the bug, applies the fix, checks net debit equals delivered work, no billing rows) |
| 5 | `pay-now` and `music-publish-internal` | Audit and recommendation: [LEGACY-FUNCTIONS-AUDIT-20261129.md](LEGACY-FUNCTIONS-AUDIT-20261129.md) | Read-only management API, logs and catalog queries |

## Running the database proofs

```sh
# a throwaway PostgreSQL 16; the scripts refuse a Supabase host
export PGHOST=/path/to/socket PGPORT=5432 PGUSER=postgres
bash scripts/db/test-ontology-refresh-incremental.sh
node scripts/db/test-claude-export-replay.mjs
node scripts/db/test-api-metering-staging.mjs --report /tmp/metering.json
```

## Owner decisions left open

- Apply ontology v2, then the incremental refresh migration; add the timer to `scripts/deploy-ovh-core.sh`.
- Apply the metering release fix before the first developer consumer is created (production has 0 today).
- Separately: `platform-api-metered.js` looks people up with `mccluster_id=ilike.<value>`, so `_` and `%`
  in a requested id act as wildcards. Use `eq` on a normalised column. Not changed here.
- Decide the two unresolved unlinked profiles (public and discoverable, no sign-in account).
- Delete or keep the `pay-now` and `music-publish-internal` deployments.
