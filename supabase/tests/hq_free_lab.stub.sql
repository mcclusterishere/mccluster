-- Test-only dependency shapes for supabase/pending/20261129120000_hq_free_lab_pilot_v1.sql and the Worker's HQ lab,
-- pilot and funnel routes. Apply after hq_stations.stub.sql in an isolated database. Never production.
--
-- Shapes copied from their canonical definitions:
--   events   replay_migrations/0073_legacy_rpc_replay_foundation.sql (id, at, name, path, props, uid)
--   leads    replay_migrations/0001_crm.sql plus org_id from replay_migrations/0055_client_connect.sql
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  at timestamptz default now(),
  name text not null,
  path text default '',
  props jsonb default '{}'::jsonb,
  uid uuid
);
alter table public.events enable row level security;
grant all on public.events to service_role;

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  name text not null,
  email text not null,
  want text not null default '',
  note text not null default '',
  page text not null default '',
  source text not null default 'direct',
  medium text,
  campaign text,
  gclid text,
  status text not null default 'new' check (status in ('new','replied','booked','closed')),
  org_id uuid references public.orgs(id)
);
alter table public.leads enable row level security;
grant all on public.leads to service_role;
