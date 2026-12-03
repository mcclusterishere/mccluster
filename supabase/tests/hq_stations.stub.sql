-- Test-only dependency shapes for supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql
-- and the Worker's HQ routes (workers/mccluster/src/hq/stations.js). Apply after supabase_api_roles.stub.sql
-- in an isolated database. Never production.
--
-- Shapes copied from their canonical definitions:
--   orgs / org_members      replay_migrations (house-owner membership: orgs.slug = 'mccluster', role = 'owner')
--   control_audit           replay_migrations/0047_control_authority_core.sql
--   m_auth_user_links       replay_migrations/0049_m_account_people.sql (and m_people.status)
--   action_cohorts / action_cohort_members   come from the real 20261002061056_action_network_gamification_v1.sql,
--                           applied by scripts/test-hq-stations-db.sh after this stub.
create table if not exists public.orgs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null default '',
  kind text not null default 'house',
  enabled boolean not null default true
);
create table if not exists public.org_members (
  org_id uuid not null references public.orgs(id) on delete cascade,
  profile_id uuid not null,
  role text not null,
  added_at timestamptz not null default now(),
  primary key (org_id, profile_id)
);
create table if not exists public.control_audit (
  id bigint generated always as identity primary key,
  org_id uuid references public.orgs(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_kind text not null default 'system',
  event text not null,
  capability text,
  resource_type text,
  resource_id text,
  command_id uuid,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
alter table public.m_people add column if not exists status text not null default 'active'
  check (status in ('active', 'merged', 'disabled'));
create table if not exists public.m_auth_user_links (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  m_uid uuid not null references public.m_people(id) on delete cascade,
  link_method text not null default 'bootstrap',
  is_primary boolean not null default true,
  linked_at timestamptz not null default now()
);
alter table public.orgs enable row level security;
alter table public.org_members enable row level security;
alter table public.control_audit enable row level security;
alter table public.m_auth_user_links enable row level security;
revoke all on public.orgs, public.org_members, public.control_audit, public.m_auth_user_links from anon, authenticated;
grant all on public.orgs, public.org_members, public.control_audit, public.m_auth_user_links to service_role;
grant all on public.m_people to service_role;
-- storage.buckets: only the columns the learning and HQ migrations write (Supabase storage schema)
create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean not null default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz not null default now()
);
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
