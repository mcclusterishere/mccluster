# Pending migrations

## HQ onboarding stack — pending, 2026-11-29

The HQ station/private-project file `20261128190000_hq_stations_creator_studio_projects_v1.sql`
(including #888's consent-withdrawal amendment) must precede
`20261129120000_hq_free_lab_pilot_v1.sql`. Both remain pending and have paired rollback files.
Dependencies, local rehearsal commands, owner decisions and reverse rollback order are in
`PROMOTION-ORDER.md` sections 23–24. Local booking checkout uses a Stripe test stand-in;
real Stripe test mode remains a separate proof. No production apply, deployment, enrollment,
live charge or outreach is authorized by the backlog audit.

## Production update — 2026-11-24

The audit applied `ai_context_workstreams_v1` (`20261124164529`),
`commerce_stripe_reconciler_v3` (`20261124164724`),
`equity_uprise_clipping_sources` (`20261124164851`), and
`action_bounty_claim_existing_row_guard_v1` (`20261124164904`). Their exact files
are now under `supabase/migrations/`. A concurrent session also applied
`member_fronts_shared_revision_directory` (`20261124164026`); its actual stored SQL
is recorded there. **Do not apply the older `member_fronts_v1.sql` over it.**
The ledger is 389 at this checkpoint. The actual receipt and remaining release
steps are `docs/control-plane/evidence/migration-audit-applied-2026-11-24.md`;
the complete candidate audit is `docs/control-plane/evidence/migration-audit-2026-11-24.md`.
This dated update supersedes the historical pending labels for those five changes below.


Read `PROMOTION-ORDER.md` (in this folder) for the order in which the files here
are meant to be applied, what each needs first, and how each is tested.

`live-callers.json` lists every RPC, table and bucket that shipped code (`js/`,
root pages, `workers/mccluster/src`, `workers/mccluster-mcp/src`,
`supabase/functions/`) calls but that is not deployed. Since 2026-10-29 a name
counts as deployed only when `supabase/schema-manifest.json` (what the CI reset
builds) AND the latest production evidence
(`docs/control-plane/evidence/production-schema-snapshot-<date>.json`) both have
it; a name only replay SQL defines is not deployed. `pending_only` names
(pending, not applied) are defined by the named file here and fail in
production until it is promoted; `missing_everywhere` names have no pending SQL.
`scripts/test/rpc-names-exist.test.mjs` fails on any such name missing from the
list and on any entry that is stale, so the list only shrinks: promoting a file
and committing the new production snapshot means removing its names. Regenerate
the view with `RPC_NAMES_REPORT=1 node scripts/test/rpc-names-exist.test.mjs`.

Promoted 2026-11-23, with Matthew's approval: the network connections consent guard (`PROMOTION-ORDER.md` section 13) and
Environment event-store parts 03, 04 and 05 (section 12). The ledger now has **384 rows**, latest
`20261123174034 eup_environment_events_v1_05` (digest `8af712520bdf7daf353b36b801eb568849ed9bb1088e57b48ffd2e364c97ed9c`).
Each ledger row holds one stored statement: the committed file without its final line feed. The files moved unchanged, so
each is its stored statement plus one trailing line feed; the md5 below is the stored statement's, and the file gives it with
its last byte removed (the 2026-11-20 rows kept that byte and match their files whole). Evidence:
`docs/control-plane/evidence/releases-2026-11-23/LEDGER-384-APPLIED.md` and
`docs/control-plane/evidence/production-schema-snapshot-2026-11-23.json`. The rollbacks stay here under their pending names.

| Pending file (moved) | Applied as | Stored statement |
|---|---|---|
| `20261119062110_network_connections_consent_guard_v1.sql` | `supabase/migrations/20261123173626_network_connections_consent_guard_v1.sql` | 11,395 bytes, md5 `a08e29b94ffe898174c199f5eac0cecf` |
| `20261119100000_eup_environment_events_v1_03.sql` | `supabase/migrations/20261123173831_eup_environment_events_v1_03.sql` | 31,084 bytes, md5 `f4a2c6df817f2e963f9c6e1b0a486bc8` |
| `20261119100000_eup_environment_events_v1_04.sql` | `supabase/migrations/20261123173951_eup_environment_events_v1_04.sql` | 26,707 bytes, md5 `d379700f7f371b9a8803f6aa6e6e05b9` |
| `20261119100000_eup_environment_events_v1_05.sql` | `supabase/migrations/20261123174034_eup_environment_events_v1_05.sql` | 12,177 bytes, md5 `2583ace662ac0494c07065e7e93ce633` |

Nothing public changed: the USGS rule and the Environment module's install and enable are Matthew's commands in Control, and
the ingest switch is a committed Worker variable that needs a pull request, a merge and a deploy (`PROMOTION-ORDER.md`
section 12). It ships `"true"` in Release 1 of 2026-11-23, with Matthew's go; with no rule the ingest asks nothing.

Promoted 2026-11-20: the guarded Drawdown credit correction and the exact mission publication,
then Environment event-store parts 01 and 02. The ledger now has **380 rows**, latest
`20261120061759 eup_environment_events_v1_02`. The 125 catalog missions are open; all 87 website
excerpts and unsupported permission claims were removed first, with all 43 research citations
preserved. Exact statements, hashes, verification and incomplete operations are recorded in
`docs/control-plane/evidence/releases-2026-11-20/RELEASE-FINISH.md`. Environment parts 03–05 and
the Connections guard remained pending until 2026-11-23 (above); the ingest flag stayed off until Release 1 of 2026-11-23
(above), and the public module remains off.

Promoted 2026-11-18: the E=Up module policy (`PROMOTION-ORDER.md` section 8) and the World missions (section 10:
10.1, 10.2 and the seven parts of 10.3), applied with the owner's approval, and the two Equity Uprise platform
migrations applied outside Git on 2026-11-14. The live ledger went from 364 to 376 rows (digest `c3657b4b…`). Each
stored statement is one statement and the committed file byte for byte (bytes and md5 below, SHA-256 in the
verification): `docs/control-plane/evidence/releases-2026-11-18/LEDGER-376-APPLIED-VERIFICATION.md`, with the
production snapshot `docs/control-plane/evidence/production-schema-snapshot-2026-11-18.json`. The moved files keep
their headers ("PENDING. Not applied to production.", the words they were applied with); their rollbacks, and the
policy's provenance record, stay here under their pending names as recovery-only artifacts:

| Pending file (moved) | Applied as | Stored statement |
|---|---|---|
| `eup_module_policy_v1.sql` | `supabase/migrations/20261117144103_eup_module_policy_v1.sql` | 26,070 bytes, md5 `1f1daee2582fd0a6f3a659350a07491e` |
| `20261117100000_action_globe_join_scope_v1.sql` | `supabase/migrations/20261117222809_action_globe_join_scope_v1.sql` | 9,521 bytes, md5 `acbb15a8fa25400006d39a586abd834f` |
| `20261117100100_action_mission_details.sql` | `supabase/migrations/20261118021521_action_mission_details.sql` | 6,809 bytes, md5 `26965b3fe8bf077d1f5e9fb5f4b22557` |
| `20261117100200_action_mission_drawdown_import_01.sql` to `_07.sql` | the seven parts below | as listed |

The Drawdown import (10.3) was one file of 188,022 bytes, too long for one `apply_migration` call that must carry the
committed file byte for byte; it became seven parts, generated by `tools/build-mission-import.mjs`, each one
transaction of at most 32,000 bytes that refuses (55000), changing nothing, before the details table exists and,
from part 02 on, before the part ahead of it is in. They were applied in order on 2026-11-18 and are now these
migrations under `supabase/migrations/`. The tool checks them and never writes them (a catalog change is a new
migration); its `--check` fails if the one file or a staged part comes back here. One rollback,
`20261117100200_action_mission_drawdown_import.rollback.sql`, undoes however many parts ran.

| Part | File | Migration name | Catalog missions | Bytes | md5 |
|---|---|---|---|---|---|
| 01 | `20261118034753_action_mission_drawdown_import_01.sql` | `action_mission_drawdown_import_01` | 1 to 14 (14) | 29,656 | `310178698d117f2a6ffe2f672fddd73a` |
| 02 | `20261118034926_action_mission_drawdown_import_02.sql` | `action_mission_drawdown_import_02` | 15 to 29 (15) | 31,009 | `4d29872c1f27f70bdea39151ed98f1eb` |
| 03 | `20261118035056_action_mission_drawdown_import_03.sql` | `action_mission_drawdown_import_03` | 30 to 44 (15) | 30,085 | `3de9c9a8c30dff70adccb7b5d4537b3f` |
| 04 | `20261118035221_action_mission_drawdown_import_04.sql` | `action_mission_drawdown_import_04` | 45 to 61 (17) | 30,241 | `2b5458737baa0e8899db5d8490b4dd92` |
| 05 | `20261118035346_action_mission_drawdown_import_05.sql` | `action_mission_drawdown_import_05` | 62 to 79 (18) | 30,478 | `15e9667dbf5e3baae43efbdc930061c3` |
| 06 | `20261118035521_action_mission_drawdown_import_06.sql` | `action_mission_drawdown_import_06` | 80 to 100 (21) | 30,418 | `5d9b005eba3c3f9df54f54ecfd9be40a` |
| 07 | `20261118035654_action_mission_drawdown_import_07.sql` | `action_mission_drawdown_import_07` | 101 to 125 (25) | 31,243 | `866f1f4b52bd1f1005e5634e369bcaee` |

Applied outside Git, 2026-11-14, with no pending file and no other copy in this repository; each is production's
stored statement, written byte for byte (each ends `commit;`, then a line feed, a carriage return and a line feed,
as stored) and searched for secrets and personal data before it was committed (none):

| Applied as | Stored statement |
|---|---|
| `supabase/migrations/20261114015120_equity_uprise_platform_registry.sql` | 17,044 bytes, md5 `5687d8ab0b1af7a8d6548bbd1ed0ebb6` |
| `supabase/migrations/20261114060150_equity_uprise_music_workspace.sql` | 13,691 bytes, md5 `ae1bd9c95a566d0a05a1ae00d0772bcb` |

Their release receipt is not in this repository. A fresh CI reset cannot pass two of the registry's preflight checks:
it has three of the four canonical apps (production registered `mnet-web` outside the replayable history), and no
authenticated McCluster owner (nothing inserts into `auth.users`). So the reset applies the registry's replay twin,
`supabase/replay_migrations/20261114015120_equity_uprise_platform_registry.sql`: the stored statement byte for byte
except those two checks, which it relaxes to refuse only a disabled canonical app and more than one owner, following
`20261016031123_anon_policy_scope_v1.sql`. It invents no owner and no app. The music workspace needs no twin. Proof,
on a disposable PostgreSQL 16 shaped like the reset before ledger row 365, through the reset script itself:
`scripts/test/eu-platform-replay.native.integration.mjs` (without the twin the reset stops at the registry; with it
rows 365 to 376 apply and build what production's 2026-11-18 snapshot records). The CI reset has not run on it yet.

Applied in full (2026-11-20 and 2026-11-23): the E=UP environmental event store (`PROMOTION-ORDER.md` section 12). Parts 01
and 02 are `supabase/migrations/20261120061725_eup_environment_events_v1_01.sql` and
`supabase/migrations/20261120061759_eup_environment_events_v1_02.sql`; parts 03 to 05 are
`supabase/migrations/20261123173831_eup_environment_events_v1_03.sql`,
`supabase/migrations/20261123173951_eup_environment_events_v1_04.sql` and
`supabase/migrations/20261123174034_eup_environment_events_v1_05.sql`.
`20261119100000_eup_environment_events_v1.rollback.sql` remains here, a recovery artifact. All files preserve their reviewed
bytes. The ingest flag ships `"true"` in Release 1 of 2026-11-23 (with no USGS rule a run asks USGS nothing), and the module
is not installed; no public activation is claimed.
See `docs/control-plane/evidence/releases-2026-11-23/LEDGER-384-APPLIED.md` for the versions and what remains.

Promoted 2026-11-23: the network connections consent guard, staged as `20261119062110_network_connections_consent_guard_v1.sql`,
is `supabase/migrations/20261123173626_network_connections_consent_guard_v1.sql`; its rollback,
`20261119062110_network_connections_consent_guard_v1.rollback.sql`, stays here (`PROMOTION-ORDER.md` section 13). A security fix,
independent of the World release: production let any member insert an accepted connection, accept their own request or move a
row to another member through the REST API (two production-only policies and the member grants); the file drops those two
policies and revokes INSERT, UPDATE and DELETE from `authenticated`, keeping the member read policy, SELECT and the RPCs the
World uses. It defines no name, so `live-callers.json` did not change for it. Applied with Matthew's approval; production's
check afterwards answered the member read policy alone and no member write.

Pending (2026-11-19): mission catalog sources, `20261119140000_mission_catalog_sources_v1.sql` with
`20261119140000_mission_catalog_sources_v1.rollback.sql` (`PROMOTION-ORDER.md` section 14): Project Drawdown's organization row
(public the moment it is inserted), the catalog-keyed link to its source page in the World and the house owner's two functions.
Applied only on Matthew's approval of the exact text, after the mission publish and its record; it refuses before the publish.
`live-callers.json` lists its names as pending only (the two functions; the table once the World's page reads it). Not applied.

Promoted publication (10.4): `supabase/migrations/20261120061714_action_mission_drawdown_publish.sql`,
after the new feed shipped and its cache window expired. Its exact stored statement is 23,619 bytes,
MD5 `9d5e9f4e9178bf52fac4255453787798`. It followed the guarded correction
`supabase/migrations/20261120061538_action_mission_drawdown_credit_fallback.sql` (16,256 bytes,
MD5 `6081a2fc43f0dc2dfe6ff56a17f5fe38`). All 125 missions are now public, with original mission
text and research citations, without the unverified website excerpts. Recovery files remain here.
`compute_claim_task_yield_v3.sql` and the other forward files still in this folder remain unapplied.

Promoted 2026-11-09 (owner-run releases; receipts under
`docs/control-plane/evidence/releases-2026-11-09/`). The live ledger went from 359 to 363
rows. Rollback files stay here under their pending names as recovery-only artifacts:

| Pending file | Applied as | Note |
|---|---|---|
| `20261109120000_music_direct_asset_versions_v1.sql` (branch draft, deleted) | `supabase/migrations/20261109175747_music_direct_asset_versions_v1.sql` | the applied SQL is the independently corrected version (lock order, settlement eligibility, 300 s replay bound); never replay the draft |
| `core_signed_nonces_v1.sql` (moved) | `supabase/migrations/20261109180829_core_signed_nonces_v1.sql` | bytes unchanged; Worker `CORE_REPLAY_STORE` not yet deployed |
| `city_arcade_v1.sql` (moved) | `supabase/migrations/20261109181623_city_arcade_v1.sql` | bytes unchanged; `ARCADE_CLOUD_ENABLED` absent, feature dormant |
| `media_operation_claims_v1.sql` (moved) | `supabase/migrations/20261109194957_media_operation_claims_v1.sql` | bytes unchanged (stored statement and file: 5895 bytes, SHA-256 `c1733f48…08c1`); the live Worker predates the claim protocol and does not call it yet |

Evidence for all four: `docs/control-plane/evidence/production-schema-snapshot-2026-11-09.json`
is a production snapshot read at 22:17 UTC that day (363 ledger rows; each of the four stored
statements equals its file here byte for byte), and `supabase/schema-manifest.json` carries the
objects all four create. `live-callers.json` → `applied_awaiting_evidence` and
`docs/control-plane/evidence/ledger-receipts.json` are therefore empty again. The read-only
verification of the fourth, whose release receipt is not in this repository, is
`docs/control-plane/evidence/releases-2026-11-09/CLAIMS-APPLIED-VERIFICATION.md`.

Promoted 2026-10-29 (owner-approved), group 0 of `PROMOTION-ORDER.md` plus
`public_music_reads_lean_v1.sql`, from
`docs/control-plane/PRODUCTION-SCHEMA-RECONCILIATION-2026-10-28.md`. Each was applied with
`apply_migration`, and the statement production stored is the committed file byte for byte
(md5 checked):

| Pending file | Applied as |
|---|---|
| `20261029100000_privilege_hygiene_v1.sql` | `supabase/migrations/20261029010919_privilege_hygiene_v1.sql` |
| `20261029100100_definer_views_invoker_v1.sql` | `supabase/migrations/20261029011001_definer_views_invoker_v1.sql` |
| `public_music_reads_lean_v1.sql` | `supabase/migrations/20261029011108_public_music_reads_lean_v1.sql` |
| `20261029100200_rls_initplan_select_wrap_v1.sql` | `supabase/migrations/20261029011314_rls_initplan_select_wrap_v1.sql` |
| `20261029100300_eu_runtime_and_media_rollup_v1.sql` | `supabase/migrations/20261029011534_eu_runtime_and_media_rollup_v1.sql` |

Their four `.rollback.sql` files stay here under the pending names, as
`20261015210000_intel_mission_canon_v1.rollback.sql` does for its promoted file
(`supabase/migrations/` holds only what production ran). Applied files' headers keep their
original pending wording, so the bytes still match production. Test:
`bash scripts/test-schema-hygiene-db.sh` on a scratch Postgres. Production evidence after
the apply: `docs/control-plane/evidence/production-schema-snapshot-2026-10-29.json`. Step 0
before them is replay-only and changed nothing in production:
`supabase/replay_migrations/20261028230000_schema_reconcile_production_only_v1.sql`
(test: `bash scripts/test-schema-reconcile-db.sh`).

Hygiene, 2026-10-27: `supabase/migrations/pending/` (a second staging folder
that the drift check could not see) was retired; its twelve unapplied files
moved here unchanged, and its five byte-identical copies of applied creator
migrations were deleted. `scripts/control-plane-drift-contract-check.mjs` now
fails if `supabase/migrations/` holds a subdirectory or a non-`.sql` file.
Removed as already applied: `20261019222500_world_place_scope_v1.sql`
(promoted as `20261021173729_world_place_scope_v1`) and
`world_news_discussions_v1.sql` with its rollback (`media_news_comments`, its
rate guard and RLS were created in production by
`20261021011443_royce_platform_actor`; the tests that read the pending file
now read that migration).


Promoted 2026-10-21: `listener_state_v1.sql` is applied in production as `20261021125121_listener_state_v1.sql`. The Pocket cross-device state table now exists, with authenticated ownership RLS, forced RLS, a 4 KiB JSON cap, and no anon read. Exact stored production SQL matches the reviewed pending source. Test: `bash scripts/test-listener-state-db.sh`. Do not replay the pending file.


Pending (2026-10-21): `member_fronts_v1.sql` gives every account its own front page (owner: "all the accounts need to be able to recreate with their own media this exact same experience"). It adds `public.member_fronts`, which only the Worker's service role reaches (forced RLS, revoked from anon and authenticated), and the public `front-media` bucket, where each account lists, writes, replaces and removes only its own folder (its auth uid), up to 2,500 files and 1 GiB (`public.front_media_has_room()`). Until it is applied, `/v1/fronts` answers 503. Test: `scripts/test-member-fronts-db.sh`. Docs: `docs/control-plane/MEMBER-FRONT-PAGES.md`. Rollback: in the file's header. Promote it using the steps below.

Pending (2026-11-10): `network_media_assets_pointer_guard_v1.sql` (rollback
`network_media_assets_pointer_guard_v1.rollback.sql`) is **source-only, NOT applied**.
It preserves the candidate from Claude commits `4ae47c5b` and `1ea9b3f0`, reconciled
with main. It is additional hardening, not a replacement for the media-signing
owner/path checks in `supabase/functions/mnet-media/storage-path.mjs` and
`workers/mccluster/src/lib/media-storage.js`. No Worker or Edge source changes,
production apply, Storage-policy changes, grant changes or rollout are authorized
by merging this pending file. A separate owner decision is required before promotion.

The existing migration `20260920071811_mnet_real_network_v1.sql` permits owners to
write their media rows and objects. The pending candidate would:

- Refuse to apply, transactionally under the table lock, while any existing row
  is not a canonical upload. A NOT VALID check still affects later updates,
  including a post foreign key's SET NULL, so legacy rows need a decision first.
- Remove direct member INSERT/UPDATE/DELETE and broader write privileges and
  write policies on `network_media_assets`, leaving owner reads intact. A trigger
  rejects member writes even if a later grant is added back.
- Pin `id`, `bucket_id` and `object_path` against UPDATE by service-role and
  SECURITY DEFINER writers too, and require new rows to point to a linked login.
- Permit owner changes through the service-only
  `network_media_assets_follow_merge(p_keep, p_merge, p_reason)` path, after an
  identity merge, with an append-only record in `network_media_asset_owner_moves`.
- Remove the three named member-write policies on `mnet-media`; signed-upload
  URLs remain the upload path. This does not protect bytes from server writes.

What must be true in production before `network_media_assets_pointer_guard_v1.sql` may be applied:

1. Re-run `scripts/db/media-asset-legacy-count.sql`: `not_canonical = 0` is
   mandatory. Use `scripts/db/media-asset-pointer-guard-precheck.sql` for counts
   by referenced surface and merge eligibility. Both are read-only, counts-only
   queries. Do not publish their operational results here. The legacy-count file
   is already on main and is unchanged by this integration. A historical result
   is not current approval or evidence. Canonical rows with an unlinked prefix
   do not block the CHECK but remain unsigned; the existing signing checks must
   stay. Decide noncanonical rows, missing referenced rows and unlinked uploads
   with the owner rather than automatically deleting or rewriting them.
2. Verify that deployed clients, including old native builds and satellites,
   do not write the table or bucket with member tokens. Check a representative
   period of API logs (at least 30 days) for authenticated POST/PATCH/DELETE on
   `/rest/v1/network_media_assets` and POST/PUT/DELETE on ordinary
   `/storage/v1/object/mnet-media/...` routes. Signed-upload PUTs are expected.
   The repository contract test only covers source in this repository.
3. Verify deployed `mnet-media` matches the repository's upload contract:
   `upload-url` must supply `upload.token` or fail. Four client fallbacks still
   POST using the member token when the token is missing. Removing the policy
   would refuse those fallbacks, so deployment compatibility must be established.
4. Verify the current schema, grants, triggers and all applicable Storage
   policies privately. `action_share_assignment_internal` and
   `publish_antisocial_collaboration` must be SECURITY DEFINER functions owned
   by a trusted server role, and `service_role` must retain the table writes.
   Unexpected triggers, policies, role inheritance or column grants require a
   fresh review. Removing three named policies is not proof that no broader
   policy grants bucket writes. Committed snapshots are fixture references,
   not a current production attestation.
5. Run `bash scripts/test-network-media-pointer-guard-db.sh` on disposable
   PostgreSQL 16 and 17 and `node --test scripts/test/network-media-pointer-guard.test.mjs`.
   Separately run `bash scripts/test-network-media-storage-flow.sh` with Docker
   for real Storage API behavior; also exercise the restricted postgres role with
   `SUPABASE_DB_IMAGE=supabase/postgres:17.11.0.018`. Native database fixtures use
   stand-ins for Storage and are not equivalent to the real API or that role.
   Keep each result explicit; an unavailable Docker run is not a pass.
6. At promotion, update `supabase/tests/action_clipping_regression.sql`: its
   hand-made `regress/clip-source-<uuid>.mp3` path lacks a linked login and would
   be rejected. Do not move this candidate to migrations or the reset manifest
   until this and the other prerequisites and owner approval are satisfied.

After a separately approved apply, test member upload, signed PUT, finalize,
post, view and discard; confirm direct member row and object writes are refused.
With the legacy count still clear, run
`alter table public.network_media_assets validate constraint network_media_assets_canonical_upload_check;`
and record verification privately. This checklist is a future procedure, not a
claim that any production action was performed for the source integration.

Rollback restores the original migration's grants and six write policies, so it
**reopens the vulnerability**. It is not a snapshot restore of arbitrary intervening
policy changes. It is a no-op if the guard was never applied, and preserves a
nonempty merge audit table and its append-only triggers. Rehearse it against the
actual pre-promotion state before choosing it as recovery.

Owner decisions and residual risks left open:

- Merge following is a manual service-role call after `m_merge_people`, not
  automatic. A chain needs one call per merged person naming the current login
  holder. Rows not eligible remain counted as `left`. The link's `admin_merge`
  marker does not identify which of multiple merged people originally held it.
  Logins left nonprimary by the existing merge are still rejected by the Edge
  function's primary-link lookup until addressed separately.
- `finalize` currently sets ready regardless of the prior status. A member can
  use that service-backed route to revive blocked/deleted/reserved rows and then
  discard them. `discard` may remove bytes referenced by proof, level or clipping
  records. Fixing those Edge routes is separate work, not supplied here.
- Service-role and other privileged writers can still delete/reinsert a row
  under the same id, or overwrite/delete its bytes. Table owners can disable
  triggers. Object pinning, a byte-version check or a Storage trigger requires
  owner decisions about takedowns, retention, erasure and recovery.
- The candidate leaves any PostgreSQL 17 MAINTAIN privilege unchanged. It does
  not make a platform-wide privilege decision.

The candidate creates no object called by shipped code, so it has no entry in
`live-callers.json`. Source merge, local fixture success, real Storage validation,
promotion and production acceptance are separate milestones.

Promoted 2026-10-30: `music_release_payment_integrity_v1.sql` is applied in production and is
`supabase/migrations/20261030001000_music_release_payment_integrity_v1.sql` (bytes unchanged,
md5 `5212054a89f62d77b2a11e8826bc73cf`; its header keeps the original pending wording). The
owner ran the file in the Supabase SQL Editor (the MCP `apply_migration` approval could not
reach him), then recorded the ledger row by hand: `supabase_migrations.schema_migrations`
version `20261030001000`, name `music_release_payment_integrity_v1`, `statements` null (so
there is no stored statement to md5 against the file), created_by `owner via SQL Editor
(#666 rollout)`; the ledger went from 353 rows (latest `20261029011534`
`eu_runtime_and_media_rollup_v1`) to 354. Its `.rollback.sql` stays here under the pending
name. Rollout as run on 2026-10-30, against the steps below:
step 1 as recorded below (unchanged); step 2 applied; step 3 every health query returned 0,
the `music_storage_object_guard_%` trigger count is 2, and there are 0 `creator_tracks`, 0
`music_orders`, 0 `music_entitlements`, 2 creator storage objects and 2 registry rows in
`public.music_creator_assets` (the backfill); step 4 PR #666 merged as `249163db`, the
"Supabase Edge Functions deploy" run 40978491536 succeeded and redeployed `music-access`,
`music-checkout` and `stripe-webhook` at 2026-10-30T00:16Z, and unauthenticated probes answer
401 / 401 / 400 (bad signature); step 4a not needed (no approved release). **Step 5 was NOT
run**: no test release, Verify + listen or test purchase is created in production; it waits
for the first real release, and is the first thing to do when that release reaches review.
Production evidence after the apply:
`docs/control-plane/evidence/production-schema-snapshot-2026-10-30.json`.

Was pending (2026-10-28): `music_release_payment_integrity_v1.sql` closes four owner security findings on creator music: (a) a release's master, preview, audio URL and artwork must be objects its creator uploaded, by the server's record (`public.music_creator_assets`, written by `music-access` when it issues an upload grant, or the owner Storage stamps), never by path; the storage update/delete/own-read policies follow the same record; (b) any change to an approved or published release sends it back to `pending_review` and takes its offers off sale, and what is published equals the frozen `reviewed_snapshot`; (c) the licence commission is `public.music_platform_fee_bps()` (1500, the same constant `music-checkout` uses), not the creator-writable offer column; (d) a music order becomes paid only from pending/failed under its stored checkout session, its terms are immutable, and entitlements need a paid order; (e) approval pins the master's exact Storage identity (object id, version, eTag, size) in `public.music_asset_versions` and its sha256 review digest, a trigger on `storage.objects` refuses overwriting, moving or deleting a pinned object or one an approved/published release references (every role), each order and entitlement records the pinned version bought, and `music-access` signs exactly that version for purchasers (revoked refuses; a takedown or replacement does not take the bought version away); (f) approval is bound to the audio BYTES the reviewer heard (owner, 2026-10-29: "still needs approval tied to the exact reviewed audio before it goes live"): `music-access` `operator-review-prepare` pins the release's master (`public.music_prepare_review`, which locks the object from then on), streams that pinned object once through an incremental SHA-256 (native `node:crypto` `createHash`, chunk by chunk, never buffered; capped at 524288000 bytes, the `creator-masters` bucket limit, and failing closed above it, on a missing object or a short/failed read) and records it write-once on the version (`public.music_record_asset_sha256`; a recompute that disagrees invalidates the version, sends its releases back to review and off sale). The music desk (`js/music-admin.js`) plays THAT pinned object and shows the short hash; Publish stays disabled until then and carries the full hash (`expected_master_sha256`) to `public.music_operator_review`, and the track guard refuses entering approved/published unless the pinned master has a recorded hash equal to it (`release_master_unhashed`, `release_master_hash_required`, `release_master_hash_mismatch`, `release_master_invalid`). The hash is in the reviewed snapshot and digest (`approved_master_sha256`); orders and entitlements record it (`asset_sha256`, set by the guards, immutable). A replacement master is a new path: back to review, a new version with no hash, verified and approved again. What is hashed: the master only. It is what is sold and delivered; the preview and artwork are public, are not sold, and are locked by path against overwrite once the release is approved; between the reviewer's listen and the approval, a same-path overwrite of the PREVIEW or ARTWORK is still possible (the master is locked from preparation on): residual, follow-up if the owner wants previews hash-bound too. Bytes are hashed once, not per download or per checkout (a full read of a master each time, against the Edge CPU budget): the pinned object cannot change (storage trigger, every role), `music_asset_version_intact()` re-checks object id, version, eTag and size on every signed URL and every new order, and the recorded hash is what was approved; `recheck: true` on `operator-review-prepare` re-hashes on demand. `music-access` now FAILS CLOSED (503) without this file. Test: `scripts/test-music-release-integrity-db.sh`. Rollback: `music_release_payment_integrity_v1.rollback.sql` (reopens the findings and loses the pinned-version record). Promote it using the steps below.

Rollout for `music_release_payment_integrity_v1.sql` (dependency-safe order; the database first, because the new functions refuse without it and the old functions work on top of it):

1. Pre-check (read-only): `select status, count(*) from public.creator_tracks group by 1; select count(*) from public.music_orders; select count(*) from public.music_entitlements; select count(*) from storage.objects where bucket_id in ('creator-masters','creator-previews','creator-artwork');` Record the numbers.
   Production read-only on 2026-10-29: 0 `creator_tracks` (0 approved/published), 0 `music_orders`, 0 `music_entitlements`, 0 objects in `creator-masters` (2 creator objects in total, in the other two buckets), `public.music_asset_versions` absent, `creator-masters` `file_size_limit` 524288000. There is no existing approved master to hash today.
2. Apply the file (it backfills: the asset registry from `storage.objects`; every approved/published release's master pinned as it stands now, or sent back to review if not its creator's or missing; each existing order's and entitlement's purchased version). The database cannot read bytes, so a backfilled pin has NO `content_sha256`: until it has one, `music_asset_version_intact()` is false, so that release is not streamed, not sold (no new order) and its purchases are not delivered (409). Production has none (step 1), so nothing goes dark.
3. Health after apply, every query must return 0 rows/0:
   - `select id from public.creator_tracks where status in ('approved','published') and coalesce(master_path,'') <> '' and approved_master_version_id is null;`
   - `select t.id from public.creator_tracks t join public.music_asset_versions v on v.id = t.approved_master_version_id where public.music_object_identity(v.bucket_id, v.object_name) is distinct from v.identity;`
   - `select id from public.creator_tracks where status in ('approved','published') and reviewed_digest is distinct from public.music_review_digest(public.music_track_reviewed_snapshot(creator_tracks));`
   - `select o.id from public.music_orders o where o.status = 'paid' and o.asset_version_id is null;` and the same for `music_entitlements e where e.revoked_at is null and e.asset_version_id is null` (any row: decide its version with the owner before step 4; music-access refuses it with 409 meanwhile)
   - `select count(*) from pg_trigger where tgrelid = 'storage.objects'::regclass and tgname like 'music_storage_object_guard_%';` returns 2.
   - No approved release without content_sha256 (expected to list every backfilled release until step 4a; 0 rows in production today): `select t.id from public.creator_tracks t left join public.music_asset_versions v on v.id = t.approved_master_version_id where t.status in ('approved','published') and (v.content_sha256 is null or v.invalidated_at is not null);`
   - Storage API smoke (test creator account): upload to a fresh grant path succeeds; re-upload with `x-upsert: true` over an object an approved/published test release references is refused and `select version from storage.objects` for it is unchanged.
4. Deploy `music-access`, then `music-checkout`, then `stripe-webhook`.
   4a. Hash backfill (only if step 3's content_sha256 query listed rows): for each listed release, an operator opens the music desk and presses **Verify + listen** (`operator-review-prepare`), which hashes the pinned master and records it; the reviewed snapshot gains the hash of the same pinned bytes and its purchases record it. A row whose master is over 524288000 bytes or whose read fails stays listed and dark: resolve it with the owner (re-upload). Re-run the query: no approved release without content_sha256 (0 rows) before step 5.
5. Health after deploy: on a test release, **Verify + listen** shows a short hash and plays the pinned object, `select content_sha256 from public.music_asset_versions where id = <version>` equals the full hash the desk returned and equals `sha256sum` of the file the creator uploaded, Publish without verifying is refused, and a second Verify answers the same hash without reading the object again (`hashed_now: false`); re-run the content_sha256 health query (0 rows); `music-access` `stream` of a published release returns a URL for the pinned `object_name`; `download` for a test purchase returns the pinned object; a revoked test entitlement returns 403; Edge logs show no `music-access dependency missing` lines; `music-checkout` for a release without `approved_master_version_id` answers 409.

Back out: functions first (redeploy the previous `music-access`, which tolerates the file either way), then the rollback file.

Applied 2026-10-31 as `20261031180839_music_direct_sales_v1.sql`: `music_direct_sales_v1` makes the hand-made `music_direct_*` tables safe for Matthew McCluster's direct checkout of his own recordings (owner, 2026-10-30: "I definitely need a direct checkout for all the music. I would like to be able to put some of my music for sale"). Offers: one per `public.music_catalog_objects` recording (FK), 50..50000 cents, the full-quality file only in the private `mcc-gated-audio` bucket under `direct-sales/`, `max_downloads` (default 5, 1..50) and `download_window_days` (default 30, 1..365), an optional sale window; anon/authenticated read only offers on sale now and only the buy-button columns (never bucket, path or file name). Orders: inserted pending with a stored Checkout Session id at the offer's own price (the guard refuses anything else); offer, session, amount and currency immutable; paid only from pending/failed; paid -> refunded is the only exit and revokes the entitlement in the same transaction. Entitlements: only for a paid order, server-random token, limit and expiry snapshotted, count only up to the limit, revocation final. `public.music_direct_fulfil()` (the one writer of paid + entitlement, re-binding session/amount/currency) and `public.music_direct_claim_download()` (one counted download under a row lock), both service-role only. Callers: `supabase/functions/music-direct-checkout`, `music-direct-access`, `stripe-webhook`; The production schema is applied; checkout code deployment and sale offers are tracked in PR #678. No buy button appears until an offer is active. Test: `scripts/test-music-direct-sales-db.sh` (also `.github/workflows/music-direct-sales-db.yml`) and `scripts/test/music-direct-sales.test.mjs`. Rollback: `music_direct_sales_v1.rollback.sql`.

Rollout for `music_direct_sales_v1.sql` (owner approval required):

1. Pre-check: orders and entitlements must be 0; active offers must satisfy the private-path contract. Inactive legacy offers are preserved. Passed on 2026-10-31.
2. Applied with `apply_migration` as `music_direct_sales_v1`, production version `20261031180839`; committed SQL is byte-identical to the stored statement.
3. Health: `select count(*) from pg_trigger where tgname like 'music_direct_%_trg';` returns 4; as anon, `select asset_path from public.music_direct_offers` is refused; `select has_function_privilege('anon', 'public.music_direct_claim_download(uuid)', 'execute');` is false.
4. Merge the PR: the "Supabase Edge Functions deploy" run deploys `music-direct-checkout`, `music-direct-access` and `stripe-webhook` from Git (replacing the hand-deployed versions). Unauthenticated probes: `music-direct-checkout` `{action:"offers"}` answers 200 with `[]`; `music-direct-access` `{action:"operator-direct-list"}` answers 401.
5. In Stripe (test mode first), the webhook endpoint already sends `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `payment_intent.payment_failed` and `charge.refunded`; nothing to add.
6. Owner, in Control → Create → Music → Direct sales (`control.html#create:music`): upload a file, set a price, put one track on sale; the album page shows "Buy <format> — $X" with the uploaded file's real format; one test-mode purchase lands on `purchase.html` with a download; a test refund closes it.

Back out: take every offer off sale on the desk (or `update public.music_direct_offers set active=false`), then the rollback file.

Promoted on 2026-10-17: `action_archive_cohort_v1.sql` is
`supabase/migrations/20261017164335_action_archive_cohort_v1.sql`, and
`action_mission_reset_v1.sql` is
`supabase/migrations/20261017164416_action_mission_reset_v1.sql`.
The Docket 516R public archive has ten cohort profiles, ten separate provider
webpages, nine canonical completed songs and one capstone event. Three simple
missions remain open; larger concepts are private partner-development drafts.
The exact production SQL and ledger are recorded. Regression gate:
`bash scripts/test-action-archive-db.sh`; public source and release notes:
`docs/control-plane/MISSION-RESET-DOCKET-516R.md`.

Pending: `world_member_regions_v1.sql` adds `public.world_member_regions()`, the World place card's members: accounts by the IP country, region code and rounded place of their latest signed-in visit, read from `public.events` (nothing new collected; service role only). Until it is applied, `GET /v1/world/members` answers `unavailable` and the card shows a dash. Test: `node --test workers/mccluster/test/world-members.test.mjs`. Rollback: `drop function if exists public.world_member_regions(integer);`. Promote it using the steps below.

A migration is committed under `supabase/migrations/` only with the exact
version production recorded for it (see `supabase/production-ledger.json` and
`docs/control-plane/DRIFT-CONTRACT.md`). A migration that is written, reviewed
and tested but not yet applied in production waits here, and says in its own
header what it fixes.

To promote one:
1. Apply it with the Supabase MCP `apply_migration` under the same name.
2. Read its version from `supabase_migrations.schema_migrations`.
3. `git mv` it to `supabase/migrations/<version>_<name>.sql` and confirm the
   file matches the stored statement byte for byte.
4. Add it to `supabase/production-ledger.json` and `core/drift-contract.json`
   and run `node scripts/control-plane-drift-contract-check.mjs`.
5. Drop any CI step that applies it from this folder.

Promoted: `action_clipping_marketplace_v1.sql` is
`20261006170955_action_clipping_marketplace_v1.sql`.

Pending: `equity_uprise_clipping_sources.sql` adds Action Network content sources
and distribution briefs. It is not applied in production. API Economic Core CI
applies it only to its isolated rebuilt database before the clipping regression.
Promote it using the steps above after production application is verified.

Promoted: `antisocial_get_social_completion_v1.sql` is
`supabase/migrations/20261015000455_antisocial_get_social_completion_v1.sql` (applied, mission open). It completes the three-level
Anti-Social mission on top of the applied draft
(`20261014185154_antisocial_get_social_three_levels_draft.sql`): the writers
for `network_connections` (request, answer, withdraw, the pair's state, my
connections with names) so "connect through the platform" exists, with
notifications; publish-together (`publish_antisocial_collaboration`, the
vouch table `action_collaboration_posts`, `antisocial_collaborations_for_me`,
the public `action_collaboration_cards`); a `review_antisocial_level` that
settles both members and awards `collaboration`; an `action_record` that
carries levels; and, last, the mission set to `open`. Behaviour tests:
`supabase/tests/antisocial_connections.behaviour.sql` and
`supabase/tests/antisocial_levels.behaviour.sql`, run by
`scripts/test-antisocial-db.sh` on a scratch Postgres (the chain: the role
stub, `supabase/tests/mnet_network_tables.stub.sql`, the gamification,
proof-review and feed-share migrations, the draft, then this file). Applying
it opens the mission; promote it using the steps above.

Pending: `commerce_stripe_reconciler_v3.sql` makes concurrent Stripe deliveries
for one sale wait for each other (a refund racing its checkout was lost),
promotes a payment the owner typed in instead of shadowing it, and keeps partial
refunds as `work_payments.refunded_cents`. The webhook calls the same functions
before and after it applies. API Economic Core CI applies it to its rebuilt
database, reruns the v1/v2 suite, then runs
`supabase/tests/commerce_stripe_reconciler_v3_regression.sql` and the two-session
race in `supabase/tests/commerce_stripe_concurrency.sh` (which fails on v2).
Production has v1 and v2 (20261006021431, 20261006023453); promote v3 with the
steps above.

Promoted: `world_gdelt_gkg_news_v1.sql` is
`supabase/migrations/20261016151123_world_gdelt_gkg_news_v1.sql` (applied
2026-10-16). The World has its news: GDELT GKG rows (`gdelt_gkg_v2`) beside
#432's dormant DOC path in the same `media_news_*` store, read through the
Worker only. `WORLD_NEWS_INGEST_ENABLED = "true"` in
`workers/mccluster/wrangler.toml`; `"false"` stops the ingest. Tested by
`scripts/test-world-news-db.sh`.

Applied as data, file removed 2026-10-27: `action_globe_demo_pins_v1.sql` put the
first pins on the World (owner, 2026-10-15: "we need to have it populated with
missions"). Production holds its three regions (US-CT, US-GA, CD-HK, written
2026-10-15) and the mission-region rows; it was run as the service role, not
recorded as a migration, and had nothing left to promote. The SQL lives on as
`supabase/tests/action_globe_demo_pins_v1.applied.sql`, the fixture
`scripts/test-mission-pins-db.sh` applies before the pins migration. Regional impact totals
still need five consenting members per region and are not seeded.

Pending: `20261015210000_intel_mission_canon_v1.sql` is the one evidence ->
claim -> briefing -> decision -> mission -> outcome schema for Halo and the
plane (design: `docs/control-plane/INTEL-TO-MISSION-CANON.md`). It reuses
`ops_ingest_*`, `ai_context.decisions`, `action_missions` and `action_proofs`
and adds the `intel_*` tables and service-role-only functions. Rollback:
`20261015210000_intel_mission_canon_v1.rollback.sql`. Behaviour test:
`supabase/tests/intel_mission_canon.behaviour.sql`, run with the dependent
tables, the rollback and a re-apply by `scripts/test-intel-canon-db.sh` on a
scratch Postgres 16. Apply as `intel_mission_canon_v1`, then promote using the
steps above. The Worker's intel routes answer `intel_schema_not_ready` until
then, and its USGS collector stays off until `INTEL_USGS_COLLECTOR_ENABLED`
is `"true"`.

Superseded and removed 2026-10-27: `20261011190000_decision_intelligence_evidence_v1.sql`
(a private schema with no grants that nothing can reach, and a second source
registry beside `ops_ingest_*`). The intel canon replaced it; the file is in
Git history only.

Pending: `policy_fellowship_ladder_v1.sql` is the Policy Fellowship ladder
(owner, 2026-10-15): every unlock as a data row (`action_unlock_rules`: the
public layer, member layers, the policy ladder, the Equity Uprise rule, which
ships disabled pending counsel, and the Whip Equipped hand-off, open to any
signed-in member; there is no voter-registration rule), status-only strict
referral verification, the ladder (any three distinct admin-verified, non-clip
missions; help a person, write a song and show up to a rally are suggestions), state Policy Fellowship cohorts and policy teams on
`action_cohorts`, the memo review loop (immutable versions with diffs, an
immutable review log, notifications) and a per-memo research collection of
unverified leads. It replaces `admit_fellow_to_cohort()` (production hash
matches `20261005054040`) with the same function plus the ladder check for
policy cohorts. Behaviour tests: `supabase/tests/policy_fellowship_ladder.behaviour.sql`,
run by `scripts/test-policy-fellowship-db.sh` on a scratch Postgres. Design,
decisions and the apply checklist: `docs/control-plane/POLICY-FELLOWSHIP-LADDER.md`.
Promote using the steps above after the owner approves it.

Promoted: `supabase/migrations/20261021050105_music_creator_one_click_v1.sql` makes creator onboarding one click
(owner, 2026-10-15). `music_creator_state()` is the server-truth show-condition
for Creator Studio (a member with a `music_creator_profiles` row never sees the
onboarding again); `music_become_creator(p_handle, p_artist_name,
p_accept_terms)` builds the profile from data the member already gave (public
name, M handle, bio, https site), asks only for a missing name or handle, and
inserts the profile and links `identity_presentations.music_enabled` in one
transaction. Idempotent; overwrites nothing. Signed-in members only (not anon).
For older deployments without the RPCs, Creator Studio can build the same answer in the browser
(`js/creator-onboarding.js`). Behaviour tests:
`supabase/tests/music_creator_one_click.behaviour.sql`, run by
`scripts/test-music-creator-db.sh` on a scratch Postgres. Rollback is in the
file header. Since 2026-10-20 (one sign-up:
"never re-enter what the profile has") it also copies the member's https
profile picture (`network_profiles.avatar_url`) into the new creator profile
and returns it as `prefill.avatar_url`, so every "Become a creator" door on the
site is one tap; the browser fallback does the same. Applied in production as `20261021050105_music_creator_one_click_v1` on 2026-10-21; stored SQL matches the source exactly.

Promoted: `anon_policy_scope_v1.sql` is
`supabase/migrations/20261016031123_anon_policy_scope_v1.sql` (applied
2026-10-16). Signed-out visitors, artist pages and the listen.html directory
read published creator profiles, tracks, offers and services again.

Pending: `action_bounty_claim_existing_row_guard_v1.sql` preserves the result of
claim-row lookup before aggregate SELECT statements overwrite PL/pgSQL FOUND.
It salvages the focused fix from PR #428 without its older migration history.
Run `bash scripts/test-action-bounty-claim-db.sh` against scratch PostgreSQL;
first claims insert, repeats are idempotent, cancelled/expired claims reuse the
row, and rejected/unfunded claims remain blocked. Promote only after applying
through the production ledger workflow above.

Pending: `live_missions_v1.sql` (rollback `live_missions_v1.rollback.sql`) adds
live missions (owner, 2026-10-15): a per-mission live policy (`required` on
every mission, owner decision), live runs with Stream input ids kept
column-private, connected segments from Cloudflare webhooks or heartbeats, a
replay ledger, hashed recording-chunk receipts, reports, the 12 publishing
opt-ins, live coverage bounties beside `action_bounties`, the public city-cell
"Live now" read, the desk's event log and kill switch, and two guards: a
coverage-bounty claim is approved or paid only behind continuous coverage of
the event window, and (once `action_live_controls.enforce_live_required` is
turned on; it ships off) a required mission takes proof only from a completed
live run. Nothing in it verifies a mission or pays a claim. Behaviour tests:
`scripts/test-live-missions-db.sh` (also with PR #444's
`mission_admin_approval_v1.sql` via `EXTRA_SQL`). Design and enable checklist:
`docs/control-plane/LIVE-MISSIONS.md`. Apply as `live_missions_v1`, then
promote using the steps above.

Pending: `20261015230000_identity_verification_levels_v1.sql` (with
`…_identity_verification_levels_v1.rollback.sql`) is the identity
verification levels (owner, 2026-10-15): a live camera video introduction
reviewed by the owner (V1), and full Hitman's Halo access (V2: a second live
video compared with the first plus a Persona government-ID check). It needs
`policy_fellowship_ladder_v1.sql` first and extends its
`action_member_verifications` / `action_unlock_rules` / `action_unlock_progress()`.
Private bucket `identity-verification-videos`, versioned consent (drafts until
the owner and counsel approve), an append-only review log, and the
`halo_full` rule shipped disabled. Behaviour tests:
`supabase/tests/identity_verification_levels.behaviour.sql`, run by
`scripts/test-identity-verification-db.sh`. Design and apply checklist:
`docs/control-plane/IDENTITY-VERIFICATION-LEVELS.md`.

Pending: `mission_admin_approval_v1.sql` (rollback `mission_admin_approval_v1.rollback.sql`)
makes "only an admin completes a mission" a database invariant (owner,
2026-10-15): proofs are born pending, a proof or assignment becomes `verified`
only under an admin token that is not the submitter's with a same-transaction
review in `action_proof_review_history` (Anti-Social levels now archived there
too), points are minted only by that review, bounties are approved only behind
a verified mission and paid only by an admin, clips have no automatic approval
and no money without an approved clip, and a mission opens only after an admin
approved it for publication. Apply after `policy_fellowship_ladder_v1.sql`.
Pending: `gated_track_mission_identity_v1.sql` (rollback alongside) is the
CIA Mind Control gated-track rule as an `action_unlock_rules` row (three
admin-verified missions and `member_identity_verified(uid, purpose)`, purpose from the rule's params), the Worker's
`music_gate_rule_state` / `music_gate_claim_rule`, and the taxonomy rows for
`music_preview_play` / `music_full_play`. Apply after the approval file and, preferably, after PR #443's identity file (both orders apply cleanly).
Both are tested by `scripts/test-mission-admin-approval-db.sh`; audit, design
and apply order: `docs/control-plane/MISSION-ADMIN-APPROVAL.md`.

Pending: `20261016010000_profile_edit_gate_v1.sql` (with
`…_profile_edit_gate_v1.rollback.sql`) is the profile edit gate (owner,
2026-10-15): profile details on a data-driven list (`profile_protected_fields`)
lock once set; a signed-in member's write that would change one is refused by
a trigger, directly or through any RPC. A change is asked for with a live
video (a new submission level, `profile_edit`, on the identity levels' own
tables, bucket and finish function) and the Persona ID check, and is applied
only by `profile_edit_review_decide()`, once, with an append-only audit.
Apply after the ladder and the identity levels. Behaviour tests:
`supabase/tests/profile_edit_gate.behaviour.sql`, run by
`scripts/test-profile-edit-gate-db.sh` (which also reruns the identity and
ladder behaviour tests on top). Design: `docs/control-plane/MEMBER-DESK-AND-PROFILE-EDIT-GATE.md`.

Pending: `20261015230000_action_mission_pins_arcs_black_business.sql` (owner mission curation,
2026-10-15; owner approval required). Missions get many pins (country regions from Natural Earth
v5.1.2 references; a "first world" list from the World Bank FY27 high-income classification, as
data), a display-only origin ("Started by the Connecticut cohort"), the policy arc (memo → reform
paper, unlocked by an admin-verified memo), and Black business listings reviewed by the desk. It
also makes existing pins display-only (`join_scope` 'anywhere'): today every pinned open mission is
unjoinable because no member has a region. Its regions (the former `action_globe_demo_pins_v1.sql`) are already in
production. Test: `scripts/test-mission-pins-db.sh`. Design and apply checklist:
`docs/action-network/MISSION-PINS-ARCS-BLACK-BUSINESS.md`.

Reconciled from production on 2026-10-16 (SQL was already applied; not re-executed):
`supabase/migrations/20261016020407_action_partner_opportunity_drafts_v1.sql`
records the private funding opportunities and partner mission drafts. It publishes
no missions and enables no claims or compensation. With it the ledger and drift
contract covered all 310 production migrations then (311 since
20261016151123).

Promoted 2026-10-17 to repair Analytics missing-function responses:
- `20261017030551_analytics_country_v1.sql` is applied in production; its exact SQL is in `supabase/migrations/`.
- `20261017030554_analytics_region_v1.sql` is applied in production; its exact SQL is in `supabase/migrations/`.
- `20261017030617_intel_mission_canon_v1.sql` is applied in production; its exact SQL is in `supabase/migrations/`.
The applied SQL headers retain their original pending wording to preserve byte-for-byte production history. The intel rollback remains in this folder; collectors remain separately controlled.

### Applied 2026-11-10: paid-media recovery

`media_operation_claims_v2.sql` moved byte-for-byte to
`supabase/migrations/20261110220135_media_operation_claims_v2.sql` after a verified
transactional production apply. Its rollback remains here and must follow a
Worker rollback. See the dated claims-v2 release receipt under
`docs/control-plane/evidence/releases-2026-11-10/`. Other candidates remain pending.

Pending: `compute_claim_task_yield_v3.sql` (rollback `compute_claim_task_yield_v3.rollback.sql`)
replaces `public.compute_claim_task` with the applied v2 body plus one optional parameter,
`p_yield_seconds integer default 0` (clamped 0..300): a claim that passes it skips tasks created
less than that many seconds ago, so a CPU node that was told a GPU node is live can leave fresh
work to it; the returned `task` JSON also carries `priority`. It creates nothing. The 4-argument
call keeps working through the default, so nothing changes until a node sends `yield_seconds`
(`MCCLUSTER_NODE_YIELD_TO_GPU_MS`, off by default; `core/src/compute/store.mjs` drops the parameter
on PostgREST PGRST202 while this file is not applied). The old 4-argument signature is dropped in
the same transaction because a second overload would make the gateway's named call ambiguous.
Test: `PGLITE_MODULE_PATH=<pinned PGlite>/dist/index.js node scripts/compute-lease-yield-sql-check.mjs`
(`supabase/tests/compute_claim_task_yield.behaviour.sql`, then the rollback and a re-apply, on a
disposable database). Never applied here. Promote it using the steps above, then
`notify pgrst, 'reload schema';` if a claim still answers PGRST202.

The 2026-11-24 compatibility review adds a fail-closed guard to both yield files:
neither may replace the owner-workspace scheduler (section 16 of `PROMOTION-ORDER.md`).
Conversely, workspace installation refuses the yield signature. Both recovery directions
verify the reviewed function body and metadata before replacing it. Combining the two
schedulers needs a separately reviewed implementation; these files deliberately do not do so.

Pending: `ai_context_workstreams_v1.sql` (rollback `ai_context_workstreams_v1.rollback.sql`) adds durable
workstream checkpoints to the private context plane: `ai_context.workstreams`, the append-only
`ai_context.workstream_events`, and four `service_role`-only `SECURITY DEFINER` functions
(`public.ops_ai_workstream_upsert`, `_event_append`, `_checkpoint`, `_resume`). It changes no existing
object. Only Core calls it (`core.workstream.checkpoint`, `core.workstream.list`, the `workstreams` source
of `core.resume`), and Core tolerates its absence: `core.resume` reports the source as `missing` and is
otherwise unchanged. Contract: `docs/control-plane/WORKSTREAM-CHECKPOINTS.md`. Order, verification and
rollback: `PROMOTION-ORDER.md`, section 15. Test:
`PGLITE_MODULE_PATH=<pinned PGlite>/dist/index.js node scripts/ai-context-workstreams-sql-check.mjs`
(disposable database; apply twice, privileges, behaviour, rollback, re-apply). Never applied here.

## Owner enrollment and workspace: prepared, not applied (2026-11-24)

`compute_owner_enrollment_v1.sql` must precede `compute_owner_workspace_v1.sql`.
Each now has a matching `.rollback.sql`. The two files remain pending; each needs
explicit approval of its final bytes before production application. Finish the separate
389-row ledger reconciliation first. Neither this review nor passing a disposable proof
authorizes application, runtime deployment or enabling owner-device work.

The enrollment file adds short-lived, single-use credential records. Core verifies the
owner before issuing them; the service-only consume function trusts that broker-issued
record. The workspace file adds pair/reservation records, two cleanup columns, guarded
owner-turn functions, and the unified five-argument `compute_claim_task_v4` +
`compute_claim_task` wrapper supporting both owner routing/pair safety and
CPU-to-GPU yield (`p_yield_seconds`). Forward installation accepts either canonical v2
or `compute_claim_task_yield_v3.sql` as a starting baseline; standalone
`compute_claim_task_yield_v3.sql` (and its rollback) still refuse to overwrite an
already unified workspace scheduler so owner routing/pair guarantees are never dropped.

Both forward files and their rollbacks run as one migration-runner-owned transaction,
with a shared advisory transaction lock and a five-second lock timeout. Function-body
SHA-256 pins and catalog checks refuse an unknown body, signature, owner, security mode,
search path or partial installation before changes. Workspace rollback goes first and
retains enrollment. Enrollment rollback refuses an installed workspace. They refuse
saved enrollment/pair/reservation records, scoped nodes, cleanup evidence and active work;
there is no force-delete option. Disable the feature and retain its schema when records
exist, then prepare an explicitly reviewed recovery plan.

Proof: `scripts/owner-workspace-native-check.mjs` passes 180 checks on PostgreSQL 17.6,
including separate sessions, actual denied-role calls, both scheduler orderings, exact
legacy restoration and the preservation of two synthetic existing nodes, 30 tasks and
40 leases. Its local mode uses selected canonical SQL and explicit Auth stand-ins.
Reconciliation CI runs `--full-reset` against the complete repository reset without those
stand-ins; that exact-head result is still required before promotion. The existing device,
workspace and yield SQL checks remain in their current CI lanes.

Full dependencies, preflight, recovery order and proof commands: `PROMOTION-ORDER.md`,
section 26. Reviewed file hashes and the before/after proof boundary:
`docs/control-plane/evidence/owner-workspace-migration-proof-2026-11-24.md`.

Pending: `production_pipeline_v1.sql` (+ `.rollback.sql`) adds the production
job records (`production_projects`, `_members`, `_assets`, `_consents`,
`_shots`, `_jobs`, `_artifacts`; RLS on, no client policies, service role only)
and `production_request_compute_cancel`, which cancels a queued compute task or
marks a leased/running one so its node stops on the next heartbeat. Contract and
callers: `docs/control-plane/PRODUCTION-PIPELINE.md`, `core/src/production/`.
It depends only on `orgs`, `ops_compute_tasks` and `ops_compute_nodes`. Checked
2026-11-28 on a disposable Postgres 16 with stubs of those three tables: apply,
cancel behaviour (queued, running, done, other org), anon/authenticated refused,
rollback, re-apply twice. Not applied in production; it needs the owner's
approval. Until it is applied the `core.production.*` tools answer 503
`PRODUCTION_NOT_APPLIED`.

Promoted (2026-12-04): `os_modules_v1.sql` is `supabase/migrations/20261204183258_os_modules_v1.sql` (applied to `zmnhbrjyhxzhkxmhkexs`, receipt `docs/control-plane/evidence/os-modules-applied-2026-12-04.md`; rollback stays at `supabase/pending/os_modules_v1.rollback.sql`). It adds the McCluster OS modular app catalog (`os_modules`, 36 seeded mini-apps with `free` / `subscription` / `one_time` / `both` / `admin_only` pricing modes), per-user entitlements & admin toggle overrides (`os_user_modules`), idempotent billing/admin events (`os_module_events`), and `os_resolve_user_modules` / `os_user_has_module`. Callers: `workers/mccluster/src/os/modules.js` (`/v1/os/modules`, `/v1/os/checkout`, `/v1/os/webhook`, `/v1/os/admin/*`). Proof: `scripts/os-modules-sql-check.mjs` + `workers/mccluster/test/os-modules.test.mjs`.
