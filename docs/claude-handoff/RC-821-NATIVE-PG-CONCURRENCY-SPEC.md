# PR #821 release candidate: native PostgreSQL concurrency and idempotency checks

Head under review: `codex/owner-ai-workspace-20261122` @ `e996acf2f5a2d560262fdf382d5b60664163904d` (6 commits over `main` @ `b51ede03`, GitHub reports `mergeable_state: clean`). The PR states that PGlite executes the real SQL but is single-connection, so multi-session lock timing is unproven. These checks close that gap on a native PostgreSQL. They are specified here because Prime has no PostgreSQL server (and installing one is outside this session's remit); they are written so an operator with `psql` against a disposable database can run them verbatim. Nothing here touches the production Supabase project.

## 0. Isolated fixture (exactly what the PR's PGlite fixture loads)

Create a throwaway database on a native PostgreSQL 15 or newer (`pgcrypto` available), then load, in this order, from the #821 checkout:

```sql
-- bootstrap identical to core/test/helpers/owner-workspace-db.mjs lines 23–35
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create schema private; create schema extensions;
grant usage on schema extensions, public to anon, authenticated, service_role;   -- Supabase grants this by default; the security-invoker RPCs need gen_random_bytes/digest
create extension if not exists pgcrypto with schema extensions;
create table auth.users(id uuid primary key,email text);
create table public.orgs(id uuid primary key,slug text unique,enabled boolean not null default true);
create table public.org_members(org_id uuid references public.orgs(id),profile_id uuid references auth.users(id),role text not null,primary key(org_id,profile_id));
create table public.shake_crew(profile_id uuid references auth.users(id));
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid; $$;
create function public.eu_is_admin() returns boolean language sql stable as $$ select false; $$;
grant usage on schema auth,private to anon,authenticated,service_role;
grant execute on function auth.uid() to anon,authenticated,service_role;
```

Then `\i` these files:

1. `supabase/replay_migrations/0072_org_helper_replay_foundation.sql`
2. `supabase/replay_migrations/20260912071000_compute_node_protocol.sql`
3. `supabase/migrations/20260919020830_compute_gateway_hardening_live_reconcile.sql`
4. `supabase/migrations/20260919021007_compute_capability_concurrency_live_reconcile.sql`
5. `supabase/migrations/20260919021013_compute_crypto_search_path_reconcile.sql`
6. `supabase/migrations/20261020210718_compute_lease_authority_v2.sql`
7. `supabase/migrations/20260919053445_operational_ontology_v1.sql` up to (not including) `create table if not exists public.ops_ontology_types`
8. `supabase/migrations/20260919043433_operator_local_ai_chat.sql`
9. `supabase/migrations/20260927222835_resident_ai_durable_vps_turn.sql`
10. `supabase/pending/compute_owner_enrollment_v1.sql`
11. `supabase/pending/compute_owner_workspace_v1.sql`

then `grant all on all tables in schema public to service_role;`, one org (`00000000-0000-4000-8000-000000000001`, slug `mccluster`), one owner and one member in `org_members`. Every session below runs as `set role service_role` unless stated. Two `psql` sessions, A and B, are enough; use `begin;` in both and interleave by hand, or drive them with a small runner (two `pg` clients). Record each result as pass or fail with the observed rows; a skipped check is reported as skipped.

Seed two online nodes `node_a`, `node_b` (`state online`, `last_seen_at now()`, `max_leases 1`, `labels.enrolled_trust owned`, `inventory {"platform":"darwin","arch":"arm64"}`) both advertising two capabilities: `{"capability":"ai.chat","implementation":"qwen3.8b.local","features":{"chat":true},"max_concurrency":1}` and `{"capability":"compute.pair.control","implementation":"exo.mlx.local","max_concurrency":1}` (the second is what `compute_reserve_pair` requires of pair members; without it section 7 fails with `PAIR_RUNTIME_UNAVAILABLE`, a fixture error, not a race result). Node ids must match `^node_[a-f0-9]{24,64}$`. Smoke check before anything else, as `service_role`: `select compute_claim_task_v4('node_missing', '{ai.chat}', '{qwen3.8b.local}', 120);` must return `null`, not an error.

## 1. Single-use enrolment credential under a race (`compute_enroll_once`)

Insert one enrolment row: `insert into ops_compute_enrollments(org_id, issued_by, display_name, platform, credential_hash, expires_at) values ('<org>', '<owner uuid>', 'race-mac', 'darwin', '<64 hex>', now()+'5 minutes');`. The node JSON must satisfy the function's shape checks, otherwise it returns `null` for the wrong reason; use this template with a different `id` (`node_` + 32 hex) and `key_fingerprint` (64 hex) per session:

```json
{"id":"node_<32 hex>","org_id":"<org>","protocol_version":"mccluster-compute/1","max_leases":1,"public_key_pem":"<any text>","key_fingerprint":"<64 hex>","inventory":{"platform":"darwin","arch":"arm64"},"capabilities":[{"capability":"ai.chat","implementation":"qwen3.8b.local","features":{"chat":true},"max_concurrency":1}]}
```

| Step | Session A | Session B |
| --- | --- | --- |
| 1 | `begin; select compute_enroll_once('<hash>', '<node json for node_c>');` (holds the row lock, do not commit yet) | |
| 2 | | `begin; select compute_enroll_once('<hash>', '<node json for node_d>');` → **blocks** on the `for update` |
| 3 | `commit;` | returns **`null`** (row now `consumed_at not null`) |

Expected: A returns `{"node_id":…,"enrollment_id":…}`; exactly one row in `ops_compute_nodes` from this credential; B's result is `null`; `select count(*) from ops_compute_nodes where id in (node_c,node_d)` = 1. Repeat with the credential expired (`expires_at now()-'1 second'`): both return `null`, no node inserted. Repeat the consumed credential a third time after commit: `null`.

## 2. One node, two gateway replicas claiming at once (`compute_claim_task_v4`)

Enqueue two queued `ai.chat` tasks for the org (`compute_enqueue_task`).

| Step | A | B |
| --- | --- | --- |
| 1 | `begin; select compute_claim_task_v4('node_a', '{ai.chat}', '{qwen3.8b.local}', 120);` (hold) | |
| 2 | | `begin; select compute_claim_task_v4('node_a', '{ai.chat}', '{qwen3.8b.local}', 120);` → **blocks** on the node row |
| 3 | `commit;` | returns **`null`** (`v_running >= max_leases`) |

Expected: one lease for `node_a`; the second task stays `queued`. This is the per-node serialisation the function comments promise; on PGlite it cannot be observed.

## 3. Two nodes, one task (`for update of t skip locked`)

Leave one queued task.

| Step | A | B |
| --- | --- | --- |
| 1 | `begin; select compute_claim_task_v4('node_a', …);` (hold; task row locked) | |
| 2 | | `begin; select compute_claim_task_v4('node_b', …);` → returns **`null` immediately** (skip locked), does not block |
| 3 | `commit;` | `commit;` |

Expected: one lease, `locked_by_node_id = node_a`, no duplicate lease rows for the task (`select task_id, count(*) from ops_compute_leases group by 1` all 1).

## 4. Node pin and pair-reservation admission

- Enqueue a task with `requirements = {"node_id":"node_a"}`. Claim as `node_b` → `null`; claim as `node_a` → lease. (The Control Room's node-pinned route depends on this.)
- Insert an `ops_compute_pair_reservations` row for `node_a` with `expires_at now()+'10 minutes'`. Enqueue an ordinary task (no `pair_reservation_id`). Claim as `node_a` → **`null`** (reserved node takes no ordinary work); claim as `node_b` → lease. Set the reservation's `expires_at` to the past; claim as `node_a` → still **`null`** (an expired but undeleted reservation keeps ordinary work out: fail-closed by design). Then release it. Prefer `compute_release_pair('<org>', '<reservation_id>', '{node_a,node_b}')` with both node ids passed as clean. `compute_reconcile_expired_pairs('<org>')` also removes it, but it releases with an empty clean list, which sets `pair_cleanup_required = true` and `state = 'draining'` on the member nodes and the claim keeps returning `null`; if that path is used, reset those columns first (`update ops_compute_nodes set pair_cleanup_required = false, state = 'online' where id in ('node_a','node_b');`). Confirm the reservation row is gone; claim as `node_a` → lease again.
- Enqueue a task with `requirements.pair_reservation_id = <that reservation>` while the reservation is live; claim as `node_a` → lease; claim as `node_b` (no reservation) → `null`.

## 5. Lease completion idempotency and fencing (`compute_transition_lease_v2` through the gateway RPCs)

Take a lease `L` for task `T` as `node_a` with token `k`; `compute_start_lease`.

| Case | Call | Expected |
| --- | --- | --- |
| a | A and B concurrently: `compute_complete_lease('node_a', L, k, '{"content":"x"}')` | both return `true`; task `done` once; one `completed_at`; output `{"content":"x"}` |
| b | After a: `compute_complete_lease('node_a', L, k, '{"content":"y"}')` | `false` (different payload refused) |
| c | After a: `compute_fail_lease('node_a', L, k, 'late', true)` | `false`; task stays `done` |
| d | Wrong token `k2`, wrong node `node_b`, or wrong attempt | `false` |
| e | Fresh lease `L2` for `node_a` on a task with `max_attempts >= 2` (default 3), `compute_start_lease`; set `L2.expires_at = now()-'1 second'`. Call `compute_claim_task_v4` as `node_b` → returns **`null`**, but `L2` is now `status='expired'` and the task is `queued`, `attempts=1`, `run_after ≈ now()+30 s` (expiry is written lazily by the next claim and the requeue carries a 30 s backoff). Either wait 30 s or `update ops_compute_tasks set run_after=now() where id=T`, then claim as `node_b` → lease `L3`, `attempt 2`, `locked_by_node_id = node_b`. Then `compute_complete_lease('node_a', L2, k_L2, …)` | `false` (lease expired, attempt 1 ≠ task attempts 2); `node_b`'s completion on `L3` → `true` |

## 6. Workspace turn submission idempotency (`ops_ai_submit_workspace_turn`)

Insert one active `ops_ai_threads` row (`status='active'`) and pick a fresh uuid `M`; do not pre-insert the message (the function writes it). Metadata `'{}'` raises `AI_TURN_METADATA_INVALID`; it needs a route. A and B concurrently call `ops_ai_submit_workspace_turn('<org>', '<thread>', M, '<assistant uuid>', 'hello', '{"workspace_route":{"mode":"node","node_id":"node_a"}}'::jsonb)`.

Expected: both return the same `(user_message_id, assistant_message_id, job_id = M, job_status = 'queued')`; exactly one `ops_ai_messages` row `M` and one `ops_agent_jobs` row `M` of type `resident_ai_turn`. A third call with a different `workspace_route` → raises `AI_TURN_ID_CONFLICT`.

Then simulate the runner taking the job: `update ops_agent_jobs set status='running', locked_by='lease-1', locked_at=now(), attempts=1 where id=M;`. Call `ops_ai_enqueue_workspace_task('<org>', M, 'lease-1', 1, '{"capability":"ai.chat","implementation":"qwen3.8b.local","input":{"prompt":"hello"},"requirements":{"node_id":"node_a"}}'::jsonb, 'turn-M-1')` twice with an identical body → one `ops_compute_tasks` row, the second result has `replayed = true`; the same key with a changed body → raises `AI_TURN_TASK_CONFLICT`; with `p_job_lease = 'lease-2'` or `p_job_attempt = 2` → raises `AI_TURN_LEASE_LOST`. `ops_ai_complete_workspace_turn` with a stale lease or attempt → `false`; after `ops_ai_stop_workspace_turn` (job becomes `canceled`) a late `ops_ai_complete_workspace_turn` → `false`.

## 7. Pair reservation races and deadlock freedom

Insert one `ops_compute_pairs` row for `{node_a,node_b}`.

- A: `begin; select compute_reserve_pair('<org>', '<pair>', '<r1>', 900);` (hold). B: `select compute_reserve_pair('<org>', '<pair>', '<r2>', 900);` → blocks on the pair row, then after A commits **raises `PAIR_BUSY`** (the function raises, it never returns `null`; B's transaction aborts, `rollback;`). Expected: two `ops_compute_pair_reservations` rows (one per member), both `reservation_id = r1`, pair `state = 'reserved'`. A `PAIR_RUNTIME_UNAVAILABLE` or `PAIR_DEVICE_UNAVAILABLE` exception is a fixture error (missing `compute.pair.control/exo.mlx.local` capability or `platform darwin` in the seed), not a race result.
- Deadlock check: A: `begin; select compute_reserve_pair(…)` holding the pair row and node rows in id order; B: `begin; select compute_claim_task_v4('node_b', …)` which locks `node_b` first. Expected: no `deadlock detected` (40P01) in either session; B waits on `node_b`, then returns `null` (reservation row present, no `pair_reservation_id` on the task). Repeat with `compute_reconcile_expired_pairs('<org>')` in B against an expired reservation while A claims: no 40P01, reservation released exactly once.
- `compute_release_pair` twice for the same `reservation_id` concurrently: one releases, the other reports already released; no negative counts; `compute_ack_pair_cleanup` with a stale or duplicate receipt returns the documented rejection.

## 8. Replay protection (`compute_accept_nonce`)

A and B concurrently: `compute_accept_nonce('node_a', '<same nonce>', now()+'5 minutes')`. Expected: exactly one `true`. After `expires_at` passes and the sweep runs, the same nonce is accepted again (bounded replay window, as `COMPUTE-NODE-PROTOCOL.md` describes).

## 9. What passes and what does not

Report per check: pass, fail (with the observed rows), or skipped. A pass on PGlite (the PR's existing `scripts/owner-workspace-sql-check.mjs`, `owner-device-sql-check.mjs`) covers the single-session semantics only; checks 1, 2, 3, 5a, 6, 7 and 8 are the multi-session ones that only a native server can show. Keep the database disposable and drop it afterwards; it holds synthetic identities only.

## Runner (optional)

A small Node runner using two `pg` clients can automate the table above: open connections A and B, `begin` on A, issue A's statement, start B's statement as a pending promise, assert it has not resolved after 200 ms (blocked) or has resolved (skip-locked), `commit` A, await B, compare. The repository's fixture loader order above is the contract; the runner adds nothing to the SQL.
