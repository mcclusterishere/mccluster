-- Test-only shapes of the live Music catalog rows the Creator Studio DAW reads (the Release Wall and Music's
-- Tracks view list published creator releases). Columns copied from supabase/migrations/20260920041011_music_creator_platform_v1.sql
-- and replay_migrations/0003_creator_cuts.sql, only those read here. Never production.
create table if not exists public.creator_tracks (
  id uuid primary key default gen_random_uuid(),
  m_uid uuid,
  title text not null,
  artist text,
  genre text,
  poster_url text,
  slug text,
  status text not null default 'draft',
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.music_creator_profiles (
  m_uid uuid primary key,
  handle text unique,
  artist_name text,
  status text not null default 'active'
);
grant all on public.creator_tracks, public.music_creator_profiles to service_role;
