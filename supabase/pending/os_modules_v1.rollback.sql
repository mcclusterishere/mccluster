-- Rollback for supabase/pending/os_modules_v1.sql

revoke execute on function public.os_resolve_user_modules(uuid, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.os_user_has_module(uuid, text, boolean) from public, anon, authenticated, service_role;

drop function if exists public.os_resolve_user_modules(uuid, boolean);
drop function if exists public.os_user_has_module(uuid, text, boolean);

drop policy if exists os_user_modules_self_select on public.os_user_modules;
drop policy if exists os_modules_public_select on public.os_modules;

drop table if exists public.os_module_events;
drop table if exists public.os_user_modules;
drop table if exists public.os_modules;
