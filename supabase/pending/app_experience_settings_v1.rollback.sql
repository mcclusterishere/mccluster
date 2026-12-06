-- Rollback for app_experience_settings_v1. Disposable or owner-approved use only.
-- Refuses while change history exists unless the session sets mccluster.app_experience_rollback_force = 'on'
-- first, so a rollback never silently discards who changed what. With the tables gone the Worker answers every
-- section as 'native', which is what the app shows by default.
begin;
do $guard$
begin
  if to_regclass('public.app_experience_changes') is not null
     and exists (select 1 from public.app_experience_changes)
     and coalesce(current_setting('mccluster.app_experience_rollback_force', true), '') <> 'on' then
    raise exception 'public.app_experience_changes holds history; export it or set mccluster.app_experience_rollback_force = on' using errcode = '55000';
  end if;
end $guard$;
drop function if exists public.app_experience_set(uuid, text, text);
drop function if exists public.app_experience_get();
drop table if exists public.app_experience_changes;
drop table if exists public.app_experience_settings;
commit;
