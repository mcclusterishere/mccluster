-- APP EXPERIENCE SETTINGS v1 (pending name app_experience_settings_v1): which experience the iPhone app shows.
-- PENDING ONLY. Never applied to production. Owner approval required before any apply.
-- Rollback: app_experience_settings_v1.rollback.sql. Contract: docs/control-plane/APP-EXPERIENCE.md.
--
-- The owner chooses, per section of the iPhone app, whether people see the native screens or the website page
-- for that section inside the app. Sections: play (music), home (M), world, uprise. The owner area (Control) is
-- always native and is not a section here, so the owner can never switch away the screen that switches back.
--
-- What it creates, all additive:
--   public.app_experience_settings         one row per section; mode 'native' or 'web'. Seeded 'native'.
--   public.app_experience_changes          append-only history: who changed which section, from what, to what.
--   public.app_experience_get()            every section's mode; SECURITY DEFINER, EXECUTE for service_role only.
--   public.app_experience_set(uuid,text,text)  owner-only change; SECURITY DEFINER, EXECUTE for service_role only.
-- Both tables: RLS on, no policy, no grants. They are reachable only through the two functions.
--
-- What the database decides, whatever the caller says:
--   * only an owner member of the house organization (public.orgs slug 'mccluster', public.org_members role
--     owner) may change a section; the Worker checks the same thing first;
--   * section and mode come from fixed lists; anything else is refused and nothing changes;
--   * every accepted change, including setting a section to the mode it already has, appends one history row.
begin;
set local lock_timeout = '5s';

do $guard$
begin
  if to_regclass('public.orgs') is null or to_regclass('public.org_members') is null then
    raise exception 'app_experience_settings_v1 needs public.orgs and public.org_members; nothing changed' using errcode = '55000';
  end if;
end $guard$;

create table if not exists public.app_experience_settings (
  section text primary key check (section in ('play', 'home', 'world', 'uprise')),
  mode text not null default 'native' check (mode in ('native', 'web')),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table if not exists public.app_experience_changes (
  id bigint generated always as identity primary key,
  section text not null check (section in ('play', 'home', 'world', 'uprise')),
  from_mode text check (from_mode in ('native', 'web')),
  to_mode text not null check (to_mode in ('native', 'web')),
  changed_by uuid not null,
  changed_at timestamptz not null default now()
);

insert into public.app_experience_settings (section, mode)
values ('play', 'native'), ('home', 'native'), ('world', 'native'), ('uprise', 'native')
on conflict (section) do nothing;

alter table public.app_experience_settings enable row level security;
alter table public.app_experience_changes enable row level security;

create or replace function public.app_experience_get()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'sections', coalesce(jsonb_object_agg(s.section, s.mode), '{}'::jsonb),
    'updated_at', max(s.updated_at)
  )
  from public.app_experience_settings s;
$$;

create or replace function public.app_experience_set(p_actor uuid, p_section text, p_mode text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_house uuid;
  v_from text;
begin
  if p_section is null or p_section not in ('play', 'home', 'world', 'uprise') then
    raise exception 'APP_EXPERIENCE_SECTION' using errcode = '22023';
  end if;
  if p_mode is null or p_mode not in ('native', 'web') then
    raise exception 'APP_EXPERIENCE_MODE' using errcode = '22023';
  end if;
  select o.id into v_house from public.orgs o where o.slug = 'mccluster' limit 1;
  if p_actor is null or v_house is null or not exists (
    select 1 from public.org_members m where m.org_id = v_house and m.profile_id = p_actor and m.role = 'owner'
  ) then
    raise exception 'APP_EXPERIENCE_OWNER_REQUIRED' using errcode = '42501';
  end if;
  select s.mode into v_from from public.app_experience_settings s where s.section = p_section for update;
  insert into public.app_experience_settings (section, mode, updated_at, updated_by)
  values (p_section, p_mode, now(), p_actor)
  on conflict (section) do update set mode = excluded.mode, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  insert into public.app_experience_changes (section, from_mode, to_mode, changed_by)
  values (p_section, v_from, p_mode, p_actor);
  return public.app_experience_get();
end;
$$;

revoke all on public.app_experience_settings from public, anon, authenticated, service_role;
revoke all on public.app_experience_changes from public, anon, authenticated, service_role;
revoke all on function public.app_experience_get() from public, anon, authenticated;
revoke all on function public.app_experience_set(uuid, text, text) from public, anon, authenticated;
grant execute on function public.app_experience_get() to service_role;
grant execute on function public.app_experience_set(uuid, text, text) to service_role;

commit;
