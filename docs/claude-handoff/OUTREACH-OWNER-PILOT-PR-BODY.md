<!-- claude-projects-attribution: {"github_login":"mcclusterishere"} -->
_Requested by **bdotink** · [project thread](https://claude.ai/code/project/chan_01397z37qLzQAux3CKZfAS3W?thread=cmsg_01397z37qLzQAux3CKZfAS3WGo37oJ3dfsKxZYQ8L5LC1B)_

Stacked on #850 (`feat/mentor-outreach-pipeline-20261125`, base commit `cca075675`). Main has no `outreach-pipeline/` yet, so this cannot target main until #850 lands.

## What this is

A loopback-only **Outreach owner pilot**: a local control room that exercises the review and release rules before anything touches a provider, Supabase, OVH or the Mac.

- Campaign pause, drafts-per-run cap (1 to 3), preferred worker (Shiloh or OVH)
- **Wait by default** when Shiloh is busy or offline; OVH only when fallback is explicitly allowed, and the job records `fallbackUsed`
- **Exact approval**: approve/reject and release both require the SHA-256 digest of id + sender + recipient + subject + body; any other digest is refused, decisions are single-use
- Mock delivery records synthetic message and thread IDs; duplicate release to the same recipient is refused, including under concurrent calls
- **Reply-stop**: a simulated reply suppresses the recipient, clears pending approvals, and blocks any further release
- Owner suppression (case-insensitive), interrupted-run recovery after a crash, state survives restart
- Fictional recipients only (`.example` / `.test` / `.invalid`); `liveDelivery: false`, `authMode: local-fixture`
- Server: 127.0.0.1 only, Host + Origin + per-run key + JSON content type required, 8 KB body cap, strict CSP, `no-store`
- `staging/inventory.mjs`: read-only source inventory of an upstream ref (Control nav, Core capabilities, Worker route modules, schema snapshot). Its dated output stays on Prime and is not committed.

`OWNER-PILOT.md` holds the handoff: reuse of #850 / #854 / #857 / #883 / #884 and the native vertical-slice sequence.

## Changed from the saved patch

The seven files are the saved Prime patch, applied unchanged except:
- research-time duplicate check compares recipients case-insensitively (send-time already did)
- a second test for refusal paths: foreign Origin/Host, wrong content type, oversized body, cross-draft and stale digests, unapproved release, pause, suppression beating approval, real-domain address refused, no second draft to a known recipient, interrupted run
- doc notes the inventory JSON is intentionally uncommitted

## Checks at `acfff067a`

- `node --test test/*.test.mjs` in `outreach-pipeline/` (Node 24.22.1 on Prime): 29 tests, 27 pass, 0 fail, 2 skipped (PGlite not installed; private calibration batch not on the box)
- Browser walk-through on a scratch data dir: busy Shiloh → `waiting_for_worker`; allow OVH + offline Shiloh → `review_ready | ovh | fallback`; approve exact draft → record mock delivery → simulate reply → "replied; further contact blocked", recipient suppressed, audit trail complete
- 390px: `scrollWidth === clientWidth` (390); the key is stripped from the URL and survives reload
- Diff scan: no tokens, keys, connection strings, binaries or media; only fictional addresses plus a refusal-test placeholder

## Not verified / out of scope

- **Live OVH → Shiloh routing is unverified.** Nothing here leases a real job, checks Shiloh enrollment or capacity, or measures GPU overlap. Worker choice and capacity are simulated.
- No Gmail or provider transport, no inbound reply webhook, no CRM writes, no migrations, no production rollout. The mock IDs must never be reconciled into a live CRM.
- The fixture key is local and is not production auth. Native Control integration (owner/other-tenant/anonymous tests) is step 1 of the sequence in `OWNER-PILOT.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
