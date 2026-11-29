-- Rollback for 20261129020000_ops_ontology_refresh_incremental_v1.sql. Removes only what that file added.
-- The ontology graph itself (objects, links, lineage) is untouched.
begin;
drop function if exists public.ops_ontology_refresh_status_service(uuid);
drop function if exists public.ops_ontology_refresh_incremental_service(uuid, text, boolean, uuid);
drop function if exists private.ops_ontology_refresh_input_cursor(uuid);
drop table if exists private.ops_ontology_refresh_runs;
drop table if exists private.ops_ontology_refresh_state;
commit;
