# Applied migration receipt — os_modules_v1 (2026-12-04)

Applied to production Supabase project `zmnhbrjyhxzhkxmhkexs` via Supabase MCP `apply_migration` on 2026-12-04.

## Applied record

| Version | Name | Stored bytes | Stored SHA-256 | Canonical SQL |
|---|---|---:|---|---|
| 20261204183258 | os_modules_v1 | 20,279 | cb37ffdb29267676d6258d5e48de9367201096330e8e46bccc3d6510548e3191 | `supabase/migrations/20261204183258_os_modules_v1.sql` |

- `supabase_migrations.schema_migrations.statements` holds 1 statement (`stmt_count = 1`), matching `supabase/migrations/20261204183258_os_modules_v1.sql` byte for byte (`20,279` UTF-8 bytes, SHA-256 `cb37ffdb29267676d6258d5e48de9367201096330e8e46bccc3d6510548e3191`).
- Rollback SQL remains staged at `supabase/pending/os_modules_v1.rollback.sql` (not applied to production).

## Live post-apply verification (`zmnhbrjyhxzhkxmhkexs`)

- `public.os_modules`: 36 seeded module rows (including the public Equity Uprise World `world` navigation entry, free `home`, and paid/admin entries).
- `public.os_user_modules`: 0 rows; `public.os_module_events`: 0 rows.
- RLS: `relrowsecurity = true` and `relforcerowsecurity = true` verified on `public.os_modules`, `public.os_user_modules`, and `public.os_module_events`.
- Function grants: `has_function_privilege` returned `false` for both `anon` and `authenticated` on `public.os_resolve_user_modules(uuid, boolean)` and `public.os_user_has_module(uuid, text, boolean)`.
- Guest check (`select module_key, access_mode, unlocked from public.os_resolve_user_modules(null, false) order by sort_order limit 10`): returned `home` (`free`, `false`), `play` (`public`, `true`), `inbox` (`paid`, `false`), `here` (`public`, `true`), `analytics` (`paid`, `false`), `world` (`public`, `true`), `games` (`public`, `true`), `marketplace` (`public`, `true`), `ai` (`paid`, `false`), `orders` (`paid`, `false`).

## Ledger boundary note

- `supabase/production-ledger.json` advances from 389 (`20261124164904`) to 390 (`20261204183258`, `os_modules_v1`, `ledger_sha256`: `1244f8440a068f37bb0440a44798cb95b98defaf0859cc3fb4c9536cf55f1389`), matching `core/drift-contract.json`.
- Live `supabase_migrations.schema_migrations` already contained two prior unrecorded 2026-11-28 rows (`20261128094143` `ai_context_dispatch_v1` and `20261128094204` `equity_fighter_chat_v1`); neither was modified or fabricated in this promotion.
- Callers (`os_modules`, `os_user_modules`, `os_module_events`, `os_resolve_user_modules`, `os_user_has_module`) in `workers/mccluster/src/os/modules.js` move from `pending_only` to `applied_awaiting_evidence` in `supabase/pending/live-callers.json` until the next full production schema snapshot and `supabase/schema-manifest.json` refresh.
