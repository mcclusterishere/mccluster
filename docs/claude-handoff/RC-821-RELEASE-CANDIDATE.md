# PR #821 non-production release candidate: review, checks, staging route

Prepared on Prime, 2026-11-23 ~04:30 UTC. Nothing merged, deployed, enrolled or tunnelled; no live database or network change.

## 1. Exact head against main

| Item | Value |
| --- | --- |
| Branch / head | `codex/owner-ai-workspace-20261122` @ `e996acf2f5a2d560262fdf382d5b60664163904d` |
| Base | `main` @ `b51ede03a4faefe000749ec71630b1a584146fed` (main has not moved since 2026-11-20; also what the live Worker runs) |
| Shape | 6 commits, 80 files, +8,156 / −274; `mergeable_state: clean`; a dry-run merge onto `main` produces a tree with no conflicts |
| CI on the head | all check runs `success`: "Isolated SQL, signed workers and Mac package", "Control Room in Chromium, synthetic transport", "Temporary protected owner workspace", and the full browser matrix; "Publish generated building artifacts" skipped |
| Relation to #823 (`dfb785e6`) | a three-way merge of #821 and #823 conflicts in `core/src/compute/gateway.mjs`, `core/src/tools/control.mjs`, `workers/mccluster-mcp/src/mcp.js`, exactly the three files #823's contract document names as adjacent blocks. #823 is not a prerequisite for this candidate; whichever lands second resolves those three files |
| Largest changes | `js/control-room-v2.js` (+549/−118), `supabase/pending/compute_owner_workspace_v1.sql` (+484), `.github/workflows/owner-ai-workspace.yml` (+397), `core/macos/mccluster-node.mjs` (+365), `core/src/compute/devices.mjs` (+271) |
| Pending SQL | `supabase/pending/compute_owner_enrollment_v1.sql` (single-use `mcen1` credentials, 10-minute expiry, `compute_enroll_once`) and `compute_owner_workspace_v1.sql` (`compute_claim_task_v4` with node pins and pair reservations, pairs, reservations, workspace turn RPCs). Both must be promoted before the Core from this head is useful |
| Flag | `CORE_OWNER_AI_WORKSPACE_ENABLED=1` gates the owner tools and closes shared-token enrolment unless `CORE_COMPUTE_ALLOW_LEGACY_ENROLL=1` |

Acceptance path chosen by the owner: node-pinned Control Room receipts (`route {mode:'node', node_id}`, receipt in the assistant message metadata: node id, model, `hardware_mode`, tokens per second). #823's signed `mccluster-job-receipt/1` is not required.

## 2. Checks run on Prime against this head (isolated fixtures, PGlite 0.5.17, Node 24)

| Suite | Result |
| --- | --- |
| `scripts/owner-device-sql-check.mjs` (`MCCLUSTER_DEVICE_SQL_TESTS_REQUIRED=1`) | **pass**, 37 assertions, `concurrent_sessions: false` |
| `scripts/owner-workspace-sql-check.mjs` | **pass**, 101 assertions plus the legacy lease suite, `concurrent_sessions: false`, `physical_hardware_verified: false` |
| `core/test/owner-workspace-e2e.test.mjs` (loopback-only preload) | **not executable on Windows**: the fixture's child processes fail with `ERR_UNSUPPORTED_ESM_URL_SCHEME` (absolute Windows paths handed to Node where a `file://` URL is required) |
| `core/test/owner-*.test.mjs`, `pair-adapter`, `simulated-mac-worker`, `node-agent-stream-lifecycle`, `ollama-cancellation`, `control-tools` | **not executable on Windows**: `C:\C:\…%20…` paths (URL path used as a filesystem path in shared helpers) and the same ESM URL error; the only assertion failure ("protected local worker identity/configuration could not be read") follows from those paths |
| `scripts/test/macos-node`, `macos-package`, `owner-ai-workspace`, `owner-ai-presentation`, `owner-ai-staging-page` | **not executable on Windows**: `ENOENT C:\C:\…%20…\control.html` |

Reading: the SQL contract is verified here on the isolated database; the runtime and browser suites are verified by the head's own Linux CI, not by Prime. The Windows failures are test-harness path portability (the #821 helpers use `fileURLToPath` correctly; the breakage is in how child processes and shared main-side helpers receive absolute paths). Worth a small follow-up in the PR, not a release blocker. Outputs: `evidence\2026-11-22-prime\pr821-fixture-checks\`.

## 3. Native PostgreSQL concurrency and idempotency

Specified, not run: Prime has no PostgreSQL server. `RC-821-NATIVE-PG-CONCURRENCY-SPEC.md` gives the exact isolated fixture (the PR's own load order), two-session `psql` steps and expected outcomes for: the single-use credential race, two gateway replicas claiming for one node, two nodes and one task (`SKIP LOCKED`), node pins and pair-reservation admission, completion idempotency and attempt fencing, workspace-turn submission idempotency, pair reservation races and deadlock freedom, and nonce replay. Checks 1, 2, 3, 5a, 6, 7 and 8 are the ones PGlite cannot show.

## 4. Private staging route for the physical Macs: none approved and ready

What exists:

- #821's staging is a GitHub-hosted, 35-minute, access-code-gated page behind a **trycloudflare** tunnel (public hostname, random code, encrypted handoff). Its README states a real Mac worker cannot pass the browser cookie gate and that the compute enrolment and lease routes must not be exempted from it. It is for the browser walkthrough with simulated workers, not for physical Macs, and the owner has ruled out starting a public tunnel.
- #823's staging is loopback-only on the machine that runs it; a Mac cannot reach it.
- The repository's approved pattern for a private HTTPS surface is **Cloudflare Tunnel plus Cloudflare Access** (Seek First and Hitman's Halo: loopback-only systemd service, outbound tunnel, Access in front). No staging hostname for the Core exists under that pattern.
- Production `compute.mccluster.org` is live again since 03:46 UTC but runs `main`-era Core `eb942248`, without #821's SQL or routes; it is production, not staging.

A constraint for the route design: the node agent (`core/src/compute/node-agent.mjs`) sends only its own signed headers; it has no setting for Cloudflare Access service-token headers. An Access-fronted staging hostname therefore needs either an Access **bypass policy for Shiloh's egress IP** or a WARP/Zero Trust device enrolment on the Macs (Dot's call); a hostname without Access relies on the gateway's own enrolment credential and Ed25519 signatures, which is how production already works.

### Approval record

Approved by the owner (Matthew) in chat on 2026-11-23 (~04:40 UTC): "Approve, hand to Dot." Scope approved: one staging hostname on the existing Cloudflare zone, served by the existing `cloudflared` on the OVH host to a second loopback-bound Core compute gateway running #821 head `e996acf2` with its own isolated database, behind a Cloudflare Access policy for Shiloh. Dot owns the execution and the physical Macs; this session executes nothing on OVH or the Macs for it. Operator brief: `DOT-HANDOFF-821-STAGING.md`.

### Smallest next approval (owner), as it was put before the approval

Approve one staging hostname on the existing Cloudflare zone, served by the existing `cloudflared` on the OVH host as an additional ingress rule to a second, loopback-bound Core compute gateway running #821's head on its own port with its own isolated database, and protected by a Cloudflare Access policy that admits only Shiloh's egress IP (or the Macs' WARP identities). Concretely the approval names: the hostname (for example `staging-compute.mccluster.org`), the loopback port, the isolated database choice (a native PostgreSQL on the OVH host loaded with the fixture order in the spec, which also lets the concurrency checks run there), and the Access policy. No VPS port opens, no credential is posted, production units are untouched.

### Operator steps after that approval (Dot, not this session)

1. On the OVH host: install PostgreSQL locally (loopback), create the disposable database, load the fixture order from `RC-821-NATIVE-PG-CONCURRENCY-SPEC.md` section 0, run the two-session checks, record pass/fail.
2. Check out `e996acf2` under a separate path, run the compute gateway with `CORE_COMPUTE_PORT=<staging port>`, `MCCLUSTER_ORG_ID=<house org>`, `CORE_OWNER_AI_WORKSPACE_ENABLED=1`, and a PostgREST in front of the staging database (or #823's PostgREST shim if that is accepted as a staging tool), never the production `core.env`.
3. Add the ingress rule for the approved hostname to `/etc/cloudflared/config.yml`, apply the Access policy, confirm `https://<hostname>/health` answers `mccluster-compute-gateway` from a Shiloh address and 403 from elsewhere.
4. On each Mac: `node core/macos/mccluster-node.mjs install --setup-file … --dry-run`, then the real install with a fresh single-use credential from the staging Devices pane (or, if the Devices pane is not staged, the legacy token with `CORE_COMPUTE_ALLOW_LEGACY_ENROLL=1` on the staging gateway only); distinct device names; one node-pinned chat per Mac; keep both receipts (node id, model digest, `hardware_mode`, tokens per second).
5. Tear the hostname and database down after the receipts are in, or keep them only under the same Access policy.

## 5. Boundaries kept

No merge, no deploy, no tunnel started, no live database or network change, no device enrolled, no credential read or posted. The only writes this session made anywhere today were the OVH netboot restore (receipted) and local files on Prime.
