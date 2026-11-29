-- Rollback for 20261129180000_creator_studio_daw_v1.sql (PENDING). Drops the DAW session versions, assets index,
-- review notes, credits, release requests and take release consents. Files in the private bucket creator-studio-assets are NOT deleted here,
-- and takes (creator_studio_takes) are untouched.
drop table if exists public.creator_studio_take_release_consents;
drop table if exists public.creator_studio_release_requests;
drop table if exists public.creator_studio_review_notes;
drop table if exists public.creator_studio_credits;
drop table if exists public.creator_studio_sessions;
drop table if exists public.creator_studio_assets;
alter table if exists public.creator_studio_projects drop column if exists artwork_asset_id;
drop function if exists public.creator_studio_daw_append_only();
drop function if exists public.creator_studio_release_guard();
drop function if exists public.creator_studio_release_consent_guard();
