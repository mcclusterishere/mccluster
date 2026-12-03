-- HQ stations v1 + Creator Studio private projects v1 (PENDING: not applied to production).
--
-- What this adds, on the one data plane (Supabase zmnhbrjyhxzhkxmhkexs), for the first
-- Equity Uprise HQ slice (docs/design/equity-uprise-building/HQ-STATION-WIRING.md):
--
--   hq_station_bindings              which app record an HQ station opens (a private Creator
--                                    Studio project, or a learning HSEEP exercise), for which
--                                    cohort, and whether the owner has it switched on. Station IDs
--                                    come from production/hq-module-training-map-v1.json. A
--                                    binding is navigation, never authorization: the Worker still
--                                    checks the target's own membership on every call.
--   creator_studio_projects          a private Creator Studio project (no public visibility here)
--   creator_studio_project_members   who may open it; revocation keeps the row (revoked_at) so
--                                    history survives and a revoked member fails closed
--   creator_studio_takes             a consented recording take; the row cannot exist without the
--                                    consent version, statement digest and time. Consent can be
--                                    withdrawn (by the person who recorded it, or by the house owner
--                                    on their request): the row and its audit trail stay, playback
--                                    stops for good, and other members no longer see it
--   storage bucket creator-studio-takes   private; no storage policies, so only the Worker's
--                                    service role reaches it, through short-lived signed URLs
--
-- What this does NOT add: no auth, no roles, no second audit ledger (writes are audited in
-- public.control_audit by the Worker), no cohort table (cohort seats stay in
-- public.action_cohort_members), no exercise/evidence tables (the synthetic cohort exercise uses
-- the existing public.learning_hseep_* and learning_lab_sessions/learning_evidence_events).
--
-- Written by Worker `mccluster` with the service role. RLS: an active member reads their own
-- project, its members and its takes; nobody writes from a client; anon reads nothing.
-- Idempotent: safe to run twice.

-- ---------------------------------------------------------------------------
-- Creator Studio private projects
-- ---------------------------------------------------------------------------
create table if not exists public.creator_studio_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 120),
  visibility text not null default 'private' check (visibility = 'private'),
  synthetic boolean not null default false,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

create table if not exists public.creator_studio_project_members (
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'participant' check (role in ('owner', 'participant')),
  granted_by uuid not null references auth.users(id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id),
  primary key (project_id, user_id),
  check ((revoked_at is null) = (revoked_by is null))
);
create index if not exists creator_studio_project_members_user
  on public.creator_studio_project_members (user_id) where revoked_at is null;

create table if not exists public.creator_studio_takes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  label text not null check (char_length(label) between 1 and 80),
  consent_version text not null check (consent_version ~ '^[a-z0-9][a-z0-9.-]{2,63}$'),
  consent_statement_sha256 text not null check (consent_statement_sha256 ~ '^[0-9a-f]{64}$'),
  consented_at timestamptz not null,
  storage_path text not null unique check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webm|ogg|m4a|mp4)$'),
  content_type text not null check (content_type in ('audio/webm', 'audio/ogg', 'audio/mp4')),
  byte_size integer not null check (byte_size between 1 and 26214400),
  duration_ms integer check (duration_ms between 0 and 600000),
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  finalized_at timestamptz,
  withdrawn_at timestamptz,
  withdrawn_by uuid references auth.users(id),
  withdrawal_reason text,
  constraint creator_studio_takes_consent_window check (consented_at <= created_at + interval '5 minutes')
);
-- Columns and checks are (re)stated here so a database that already ran the first draft of this file converges.
alter table public.creator_studio_takes add column if not exists withdrawn_at timestamptz;
alter table public.creator_studio_takes add column if not exists withdrawn_by uuid references auth.users(id);
alter table public.creator_studio_takes add column if not exists withdrawal_reason text;
alter table public.creator_studio_takes drop constraint if exists creator_studio_takes_status_check;
-- the first draft's unnamed status/finalized check was auto-named creator_studio_takes_check; every check in this
-- file is named, so that name only ever means the old rule
alter table public.creator_studio_takes drop constraint if exists creator_studio_takes_check;
alter table public.creator_studio_takes drop constraint if exists creator_studio_takes_lifecycle;
alter table public.creator_studio_takes add constraint creator_studio_takes_lifecycle check (
  status in ('pending', 'ready', 'withdrawn')
  and (status <> 'ready' or finalized_at is not null)
  and (status <> 'pending' or finalized_at is null)
  and ((status = 'withdrawn') = (withdrawn_at is not null))
  and ((withdrawn_at is null) = (withdrawn_by is null))
  and (withdrawal_reason is null or char_length(withdrawal_reason) between 3 and 400)
);
create index if not exists creator_studio_takes_project
  on public.creator_studio_takes (project_id, created_at desc);

-- A take keeps what it was consented as. Only pending -> ready (once), and pending or ready -> withdrawn
-- (once, for good) may change; a withdrawn take never changes again and is never deleted here.
create or replace function public.creator_studio_take_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'creator studio takes are not deleted here' using errcode = '42501';
  end if;
  if new.id <> old.id or new.project_id <> old.project_id or new.created_by <> old.created_by
     or new.label <> old.label or new.consent_version <> old.consent_version
     or new.consent_statement_sha256 <> old.consent_statement_sha256 or new.consented_at <> old.consented_at
     or new.storage_path <> old.storage_path or new.content_type <> old.content_type
     or new.created_at <> old.created_at then
    raise exception 'a take keeps its consent and file' using errcode = '42501';
  end if;
  if old.status = 'withdrawn' then
    raise exception 'a withdrawn take does not change' using errcode = '42501';
  end if;
  if new.status = 'withdrawn' then
    if new.finalized_at is distinct from old.finalized_at or new.byte_size <> old.byte_size
       or new.duration_ms is distinct from old.duration_ms then
      raise exception 'withdrawing a take changes nothing else' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.withdrawn_at is not null or new.withdrawn_by is not null or new.withdrawal_reason is not null then
    raise exception 'only a withdrawal sets the withdrawal fields' using errcode = '42501';
  end if;
  if old.status = 'ready' and (new.status <> 'ready' or new.finalized_at is distinct from old.finalized_at
     or new.byte_size <> old.byte_size or new.duration_ms is distinct from old.duration_ms) then
    raise exception 'a finished take does not change' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists creator_studio_take_guard on public.creator_studio_takes;
create trigger creator_studio_take_guard before update or delete on public.creator_studio_takes
  for each row execute function public.creator_studio_take_guard();

-- The caller is an active member of the project (RLS only; the Worker checks the same thing itself).
create or replace function public.creator_studio_is_member(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.creator_studio_project_members m
    join public.creator_studio_projects p on p.id = m.project_id and p.archived_at is null
    where m.project_id = p_project and m.user_id = (select auth.uid()) and m.revoked_at is null
  )
$$;
revoke all on function public.creator_studio_is_member(uuid) from public, anon;
grant execute on function public.creator_studio_is_member(uuid) to authenticated, service_role;

alter table public.creator_studio_projects enable row level security;
alter table public.creator_studio_projects force row level security;
alter table public.creator_studio_project_members enable row level security;
alter table public.creator_studio_project_members force row level security;
alter table public.creator_studio_takes enable row level security;
alter table public.creator_studio_takes force row level security;

drop policy if exists creator_studio_projects_member_read on public.creator_studio_projects;
create policy creator_studio_projects_member_read on public.creator_studio_projects
  for select to authenticated using ((select public.creator_studio_is_member(id)));
drop policy if exists creator_studio_members_member_read on public.creator_studio_project_members;
create policy creator_studio_members_member_read on public.creator_studio_project_members
  for select to authenticated using ((select public.creator_studio_is_member(project_id)));
drop policy if exists creator_studio_takes_member_read on public.creator_studio_takes;
create policy creator_studio_takes_member_read on public.creator_studio_takes
  for select to authenticated using (
    (select public.creator_studio_is_member(project_id))
    and (status <> 'withdrawn' or created_by = (select auth.uid()))
  );

revoke all on table public.creator_studio_projects, public.creator_studio_project_members, public.creator_studio_takes
  from public, anon, authenticated;
grant select on table public.creator_studio_projects, public.creator_studio_project_members, public.creator_studio_takes
  to authenticated;
grant select, insert, update on table public.creator_studio_projects, public.creator_studio_project_members, public.creator_studio_takes
  to service_role;

-- ---------------------------------------------------------------------------
-- HQ station bindings
-- ---------------------------------------------------------------------------
create table if not exists public.hq_station_bindings (
  station_id text primary key check (station_id ~ '^(b1|f[1-6]|l7)-[a-z0-9-]{2,60}$'),
  target_kind text not null check (target_kind in ('creator_studio_project', 'hseep_exercise')),
  target_id uuid not null,
  cohort_id uuid references public.action_cohorts(id) on delete set null,
  synthetic boolean not null default false,
  enabled boolean not null default false,
  bound_by uuid not null references auth.users(id),
  bound_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- an exercise station is only ever a synthetic cohort exercise in v1
  check (target_kind <> 'hseep_exercise' or (synthetic and cohort_id is not null))
);
create index if not exists hq_station_bindings_target on public.hq_station_bindings (target_kind, target_id);

alter table public.hq_station_bindings enable row level security;
alter table public.hq_station_bindings force row level security;
revoke all on table public.hq_station_bindings from public, anon, authenticated;
grant select, insert, update on table public.hq_station_bindings to service_role;

-- ---------------------------------------------------------------------------
-- Private bucket for takes (only where the Supabase storage schema exists)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('creator-studio-takes', 'creator-studio-takes', false, 26214400,
            array['audio/webm', 'audio/ogg', 'audio/mp4'])
    on conflict (id) do update
      set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

comment on table public.hq_station_bindings is 'Which app record an Equity Uprise HQ station opens. Navigation only: every call re-checks the target''s own membership. Station IDs: docs/design/equity-uprise-building/production/hq-module-training-map-v1.json.';
comment on table public.creator_studio_projects is 'Private Creator Studio projects. Members in creator_studio_project_members; consented takes in creator_studio_takes; files in the private bucket creator-studio-takes.';
comment on table public.creator_studio_takes is 'A recording take. Cannot exist without consent version, statement digest and time; keeps them forever. A withdrawn take keeps its row and audit trail, is never played again, and is visible only to the person who recorded it. Its file stays in the private bucket until the owner sets a retention rule.';
