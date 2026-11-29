# Legacy Edge Functions audit: `pay-now`, `music-publish-internal` (2026-11-29)

Read-only. Nothing was deleted, disabled, redeployed or called. Deployed code
was read with the Supabase management API (`get_edge_function`); traffic was
read from `function_edge_logs`; database references from `cron.job` and
`pg_proc`.

## Summary

| | `pay-now` | `music-publish-internal` |
| --- | --- | --- |
| Deployed | ACTIVE, version 665, last deployed 2026-11-26 01:32 UTC (CI redeploys it with every push that touches `_shared/`) | ACTIVE, version 3, created and last deployed 2026-09-20 (03:58 and 05:56 UTC) |
| Gateway JWT | `verify_jwt = false` (`supabase/config.toml`) | `verify_jwt = true`; not declared in `config.toml` |
| What the deployed code does | `410 {"error":"gone","use":"checkout"}` for every non-OPTIONS request, before Stripe is touched (`RETIRED = true`). The old Stripe code is kept below the switch | `410 {"error":"publisher_disabled"}` for every request. That is the whole function: a 5-line stub, no imports beyond the runtime types |
| Source in Git | `supabase/functions/pay-now/index.ts`, the same code that is deployed (compared by reading both) | **None.** The only source is the deployed stub |
| In-repo callers | None. References are config (`config.toml`), the CI type-check list in `.github/workflows/supabase-functions-site-hosts.yml`, deploy tooling tests, security tests that assert the 410, domain-architecture notes, and docs | None. Mentioned only in security docs. Its related table `public.music_publish_tokens` (migration `20260920035813`) and `consume_music_publish_token()` have no caller in the repo |
| Database callers | 0 `cron.job` commands, 0 function bodies | 0 `cron.job` commands, 0 function bodies |
| Traffic sampled | 0 of 814 (Nov 28–29), 0 of 832 (Nov 27), 0 of 4,840 (Nov 24), 0 of 891 (Nov 22) function requests | 0 in the same four 24-hour windows |
| Related data | `public.payments` 0 rows; `public.providers` 1 row (the header says 0; it is now 1, unused by any live path) | `public.music_publish_tokens` 0 rows, ever-max `created_at` null |
| Replacement | `checkout` (house and tenant payments) and `music-direct-checkout` (music) | Creator Studio publishing through `music-access` and Worker `mccluster` `/v1/music/*` (`workers/mccluster/src/music/router.js`) |

## Recommendations

**`pay-now`: deprecate, then delete the deployment (owner decision).**
It is already inert and costs nothing to keep, but it is a `verify_jwt=false`
payment function whose old code is one boolean away from minting Stripe sessions
anonymously. Steps, in order, none taken here:

1. Remove `pay-now` from the CI `deno check` list and from `config.toml`, so a
   push stops redeploying it.
2. Owner deletes the deployment (`supabase functions delete pay-now`).
3. Keep `supabase/functions/pay-now/index.ts` in Git for a release, then move it
   to an archive path.

Rollback: redeploy from Git (`supabase functions deploy pay-now --no-verify-jwt`).
Because the code returns 410 with `RETIRED = true`, redeploying restores the
current behaviour exactly; nothing calls it, so there is no client to break.

**`music-publish-internal`: deprecate, then delete the deployment (owner decision).**
Its deployed code is a disabled stub with no logic to preserve, so the open
question in `SECURITY-POSTURE.md` ("commit its source or delete it") resolves
toward delete. Steps, none taken here:

1. Optionally commit the 5-line stub as `supabase/functions/music-publish-internal/index.ts`
   so the deployed set matches Git while the owner decides (57/58 becomes 58/58).
2. Owner deletes the deployment.
3. Decide separately whether `music_publish_tokens` and
   `consume_music_publish_token()` (0 rows, no callers) are retired in a later
   migration. That is a schema change, so it waits for the owner.

Rollback: redeploy the stub (the content is quoted above). It answers 410 to
everyone, so redeploying is indistinguishable from today.

## Limits of this audit

- Log windows are 24 hours each and retention is finite; four windows across
  eight days were sampled, not the full history.
- External callers outside Supabase (old bookmarks, third-party scripts) can only
  be seen through traffic; none appeared in the sampled windows.
