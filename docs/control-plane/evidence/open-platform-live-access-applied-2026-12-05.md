# Applied migration receipt — open_platform_live_access_v1 (2026-12-05)

Applied to production Supabase project `zmnhbrjyhxzhkxmhkexs` via Supabase MCP `apply_migration` on 2026-12-05 UTC.

## Applied record

| Version | Name | Statements | Stored bytes | File SHA-256 | Canonical SQL |
|---|---|---:|---:|---|---|
| 20261205015304 | open_platform_live_access_v1 | 1 | 3,241 | `9aaf582059f71069b9687857679b565335dd4d5a3925b42bbcaef47be6a920f8` | `supabase/migrations/20261205015304_open_platform_live_access_v1.sql` |

- `supabase_migrations.schema_migrations` records `version = '20261205015304'`, `name = 'open_platform_live_access_v1'`, `stmt_count = 1`, `stored_bytes = 3,241`, statement digest `a7f12c80dfd3d775d645f6918a645a8c6176bb2ad65962e0c4b4c9387276c598`.
- Canonical SQL file size on disk: `3,242` UTF-8 bytes (includes single trailing `;`), SHA-256 `9aaf582059f71069b9687857679b565335dd4d5a3925b42bbcaef47be6a920f8`.

## Live post-apply verification (`zmnhbrjyhxzhkxmhkexs`)

- `pg_proc` verified `public.live_host_context()` has `prosecdef = true` (`SECURITY DEFINER`), `proconfig = ["search_path=\"\""]`, and `proacl = postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres` (`anon` and `public` revoked).
- `pg_get_functiondef('public.live_host_context()'::regprocedure)` matches the canonical migration: unauthenticated or missing-`m_uid` callers return `basis: 'none'`, house owners retain `basis: 'owner'` (`max_stage_seats: 8`), explicit grant holders retain `basis: 'grant'`, and every other signed-in M-Account member returns `can_host: true`, `basis: 'member'`, categories `['music', 'build', 'learn', 'field', 'forum']`, `max_stage_seats: 1`, `support_allowed: false`.
- Disposable PGlite suite (`scripts/open-platform-live-access-sql-check.mjs`): 13 assertions passed.

## Ledger boundary note

- `supabase/production-ledger.json` advances from 390 (`20261204183258`, `os_modules_v1`) to 391 (`20261205015304`, `open_platform_live_access_v1`, `ledger_sha256`: `af04f6a2d07b0884d49613cf7390136e08873de4cddffc0908307d1eb8c0aa2e`), matching `core/drift-contract.json`.
- Prior unrecorded 2026-11-28 rows (`20261128094143` `ai_context_dispatch_v1` and `20261128094204` `equity_fighter_chat_v1`) in live `supabase_migrations.schema_migrations` remain untouched.
