-- Creator Studio DAW v1 (PENDING: not applied to production).
--
-- Contract: docs/design/equity-uprise-building/CREATOR-STUDIO-DAW.md. Requires
-- supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql (creator_studio_projects, members,
-- takes, creator_studio_is_member) and, for the release link, the live public.creator_tracks.
--
-- The DAW is a set of views over ONE private Creator Studio project: the same tracks, clips and takes whether it is
-- opened from the Floor 4 vocal rig, the edit desk, the listening seating, the archive, or Creator Studio itself.
--
--   creator_studio_sessions         the project's DAW session (tracks, clips, patterns, mixer, tempo) as numbered
--                                   versions. A save appends a version; nothing is overwritten, so any earlier
--                                   arrangement can be reopened. Clips reference takes and assets by id, so editing
--                                   never touches an original recording.
--   creator_studio_assets           imported beats, exported stems and masters, artwork: each upload is a new row
--                                   (versioned by kind + label), its file in the private bucket creator-studio-assets
--                                   behind short-lived signed URLs, its SHA-256 recorded.
--   creator_studio_review_notes     timestamped review notes on a mix (a master asset) or a session version
--   creator_studio_credits          who did what on the project (artist, producer, engineer, writer, ...)
--   creator_studio_release_requests a project member asking for a master to be released. Approval here is the
--                                   owner's go-ahead only; PUBLISHING stays in the existing music review
--                                   (public.music_operator_review), which links the published creator_tracks row.
--   creator_studio_take_release_consents  the person who recorded a take agreeing, separately from the private
--                                   test-take consent, that a master containing it may be released (owner decision
--                                   2026-11-29). One row per take; withdrawing it is final. A master records the takes
--                                   it was rendered from (creator_studio_assets.source_take_ids); a release request
--                                   and its approval need every one of them ready and release-consented.
--
-- Recordings remain in creator_studio_takes (consent, immutable, private bucket creator-studio-takes).
-- Written by Worker `mccluster` with the service role. RLS: active members read their project's rows; nobody writes
-- from a client; anon reads nothing. Idempotent: safe to run twice.

create table if not exists public.creator_studio_sessions (
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  version integer not null check (version >= 1),
  session jsonb not null check (jsonb_typeof(session) = 'object' and pg_column_size(session) <= 1048576),
  session_sha256 text not null check (session_sha256 ~ '^[0-9a-f]{64}$'),
  note text check (note is null or char_length(note) <= 200),
  saved_by uuid not null references auth.users(id),
  saved_at timestamptz not null default now(),
  primary key (project_id, version)
);

create table if not exists public.creator_studio_assets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  kind text not null check (kind in ('beat', 'stem', 'master', 'artwork')),
  label text not null check (char_length(label) between 1 and 120),
  version integer not null default 1 check (version >= 1),
  storage_path text not null unique check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(wav|mp3|m4a|ogg|webm|png|jpg|webp)$'),
  content_type text not null check (content_type in ('audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'image/png', 'image/jpeg', 'image/webp')),
  byte_size integer not null check (byte_size between 1 and 104857600),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  duration_ms integer check (duration_ms is null or duration_ms between 0 and 3600000),
  session_version integer,
  source_take_ids uuid[] not null default '{}' check (cardinality(source_take_ids) <= 200),
  status text not null default 'pending' check (status in ('pending', 'ready')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  finalized_at timestamptz,
  check ((status = 'ready') = (finalized_at is not null))
);
alter table public.creator_studio_assets add column if not exists source_take_ids uuid[] not null default '{}' check (cardinality(source_take_ids) <= 200);
create index if not exists creator_studio_assets_project on public.creator_studio_assets (project_id, kind, created_at desc);
create unique index if not exists creator_studio_assets_version on public.creator_studio_assets (project_id, kind, label, version);

create table if not exists public.creator_studio_review_notes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  asset_id uuid references public.creator_studio_assets(id) on delete cascade,
  session_version integer,
  at_ms integer not null check (at_ms between 0 and 3600000),
  body text not null check (char_length(body) between 1 and 2000),
  author_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (asset_id is not null or session_version is not null)
);
create index if not exists creator_studio_review_notes_project on public.creator_studio_review_notes (project_id, created_at desc);

create table if not exists public.creator_studio_credits (
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  position integer not null check (position between 1 and 100),
  name text not null check (char_length(name) between 1 and 120),
  role text not null check (role in ('artist', 'featured', 'producer', 'writer', 'engineer', 'mixing', 'mastering', 'artwork', 'other')),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  primary key (project_id, position)
);
alter table public.creator_studio_projects add column if not exists artwork_asset_id uuid;

create table if not exists public.creator_studio_release_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  master_asset_id uuid not null references public.creator_studio_assets(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'published')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or char_length(decision_note) <= 1000),
  creator_track_id uuid,
  check ((status = 'requested') = (decided_at is null)),
  check (status <> 'published' or creator_track_id is not null)
);
create index if not exists creator_studio_release_requests_status on public.creator_studio_release_requests (status, requested_at desc);

create table if not exists public.creator_studio_take_release_consents (
  take_id uuid primary key references public.creator_studio_takes(id) on delete restrict,
  project_id uuid not null references public.creator_studio_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id),
  consent_version text not null check (char_length(consent_version) between 1 and 80),
  consent_statement_sha256 text not null check (consent_statement_sha256 ~ '^[0-9a-f]{64}$'),
  consented_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  check (withdrawn_at is null or withdrawn_at >= consented_at)
);
create index if not exists creator_studio_take_release_consents_project on public.creator_studio_take_release_consents (project_id);

-- Only the person who recorded a ready take of the same project gives its release consent. Afterwards the row
-- changes once, to withdrawn, and is never deleted.
create or replace function public.creator_studio_release_consent_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  t record;
begin
  if tg_op = 'INSERT' then
    select project_id, created_by, status into t from public.creator_studio_takes where id = new.take_id;
    if not found or t.project_id <> new.project_id or t.created_by <> new.user_id or t.status <> 'ready' then
      raise exception 'only the person who recorded a ready take can consent to its release' using errcode = '42501';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then raise exception 'release consents are kept' using errcode = '42501'; end if;
  if old.withdrawn_at is null and new.withdrawn_at is not null
     and (to_jsonb(new) - 'withdrawn_at') = (to_jsonb(old) - 'withdrawn_at') then
    return new;
  end if;
  raise exception 'a release consent can only be withdrawn, once' using errcode = '42501';
end;
$$;
drop trigger if exists creator_studio_release_consent_guard on public.creator_studio_take_release_consents;
create trigger creator_studio_release_consent_guard before insert or update or delete on public.creator_studio_take_release_consents
  for each row execute function public.creator_studio_release_consent_guard();

-- Sessions and review notes are history: append-only. An asset changes only pending -> ready, once.
create or replace function public.creator_studio_daw_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  o jsonb := to_jsonb(old);
  n jsonb;
begin
  if tg_op = 'UPDATE' and tg_table_name = 'creator_studio_assets' then
    n := to_jsonb(new);
    if o->>'status' = 'pending' and n->>'status' = 'ready'
       and (n - 'status' - 'finalized_at' - 'byte_size' - 'sha256' - 'duration_ms') = (o - 'status' - 'finalized_at' - 'byte_size' - 'sha256' - 'duration_ms') then
      return new;
    end if;
    raise exception 'an asset keeps its file once uploaded' using errcode = '42501';
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end;
$$;
drop trigger if exists creator_studio_sessions_append_only on public.creator_studio_sessions;
create trigger creator_studio_sessions_append_only before update or delete on public.creator_studio_sessions
  for each row execute function public.creator_studio_daw_append_only();
drop trigger if exists creator_studio_review_notes_append_only on public.creator_studio_review_notes;
create trigger creator_studio_review_notes_append_only before update or delete on public.creator_studio_review_notes
  for each row execute function public.creator_studio_daw_append_only();
drop trigger if exists creator_studio_assets_guard on public.creator_studio_assets;
create trigger creator_studio_assets_guard before update or delete on public.creator_studio_assets
  for each row execute function public.creator_studio_daw_append_only();

-- A release request is decided once; publishing (linking the creator_tracks row) happens after approval only.
create or replace function public.creator_studio_release_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'release requests are kept' using errcode = '42501'; end if;
  if new.project_id <> old.project_id or new.master_asset_id <> old.master_asset_id or new.requested_by <> old.requested_by then
    raise exception 'a release request keeps its project and master' using errcode = '42501';
  end if;
  if not ((old.status = 'requested' and new.status in ('requested', 'approved', 'declined'))
          or (old.status = 'approved' and new.status in ('approved', 'published'))
          or (old.status = new.status)) then
    raise exception 'a release request cannot go from % to %', old.status, new.status using errcode = '22023';
  end if;
  return new;
end;
$$;
drop trigger if exists creator_studio_release_guard on public.creator_studio_release_requests;
create trigger creator_studio_release_guard before update or delete on public.creator_studio_release_requests
  for each row execute function public.creator_studio_release_guard();

alter table public.creator_studio_sessions enable row level security;
alter table public.creator_studio_sessions force row level security;
alter table public.creator_studio_assets enable row level security;
alter table public.creator_studio_assets force row level security;
alter table public.creator_studio_review_notes enable row level security;
alter table public.creator_studio_review_notes force row level security;
alter table public.creator_studio_credits enable row level security;
alter table public.creator_studio_credits force row level security;
alter table public.creator_studio_release_requests enable row level security;
alter table public.creator_studio_release_requests force row level security;
alter table public.creator_studio_take_release_consents enable row level security;
alter table public.creator_studio_take_release_consents force row level security;

drop policy if exists creator_studio_sessions_member_read on public.creator_studio_sessions;
create policy creator_studio_sessions_member_read on public.creator_studio_sessions for select to authenticated
  using ((select public.creator_studio_is_member(project_id)));
drop policy if exists creator_studio_assets_member_read on public.creator_studio_assets;
create policy creator_studio_assets_member_read on public.creator_studio_assets for select to authenticated
  using ((select public.creator_studio_is_member(project_id)));
drop policy if exists creator_studio_notes_member_read on public.creator_studio_review_notes;
create policy creator_studio_notes_member_read on public.creator_studio_review_notes for select to authenticated
  using ((select public.creator_studio_is_member(project_id)));
drop policy if exists creator_studio_credits_member_read on public.creator_studio_credits;
create policy creator_studio_credits_member_read on public.creator_studio_credits for select to authenticated
  using ((select public.creator_studio_is_member(project_id)));
drop policy if exists creator_studio_release_member_read on public.creator_studio_release_requests;
create policy creator_studio_release_member_read on public.creator_studio_release_requests for select to authenticated
  using ((select public.creator_studio_is_member(project_id)));
drop policy if exists creator_studio_release_consent_member_read on public.creator_studio_take_release_consents;
create policy creator_studio_release_consent_member_read on public.creator_studio_take_release_consents for select to authenticated
  using ((select public.creator_studio_is_member(project_id)));

revoke all on table public.creator_studio_sessions, public.creator_studio_assets, public.creator_studio_review_notes,
  public.creator_studio_credits, public.creator_studio_release_requests from public, anon, authenticated;
grant select on table public.creator_studio_sessions, public.creator_studio_assets, public.creator_studio_review_notes,
  public.creator_studio_credits, public.creator_studio_release_requests to authenticated;
grant select, insert, update on table public.creator_studio_sessions, public.creator_studio_assets, public.creator_studio_review_notes,
  public.creator_studio_release_requests to service_role;
grant select, insert, update, delete on table public.creator_studio_credits to service_role;
revoke all on table public.creator_studio_take_release_consents from public, anon, authenticated;
grant select on table public.creator_studio_take_release_consents to authenticated;
grant select, insert, update on table public.creator_studio_take_release_consents to service_role;

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('creator-studio-assets', 'creator-studio-assets', false, 104857600,
            array['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'image/png', 'image/jpeg', 'image/webp'])
    on conflict (id) do update
      set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

comment on table public.creator_studio_sessions is 'Creator Studio DAW session versions (append-only). Clips reference creator_studio_takes / creator_studio_assets; originals are never edited.';
comment on table public.creator_studio_release_requests is 'A member asks to release a master. Owner approval here is a go-ahead only; publishing stays in public.music_operator_review.';
