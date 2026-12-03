-- Rollback for 20261128190000_hq_stations_creator_studio_projects_v1.sql (PENDING).
-- Drops the HQ bindings and the Creator Studio private-project tables. Takes' files in the
-- private bucket creator-studio-takes are NOT deleted here: empty the bucket deliberately first
-- if the owner says to discard them.
drop table if exists public.hq_station_bindings;
drop table if exists public.creator_studio_takes;
drop table if exists public.creator_studio_project_members;
drop table if exists public.creator_studio_projects;
drop function if exists public.creator_studio_take_guard();
drop function if exists public.creator_studio_is_member(uuid);
