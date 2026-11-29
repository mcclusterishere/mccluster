-- Ontology graph: incremental refresh, coalesced by an input fingerprint and watermark.
--
-- Status: PENDING. Not applied anywhere. Depends on supabase/pending/20261125010000_ops_ontology_graph_v2.sql.
-- Contract: docs/control-plane/ONTOLOGY-REFRESH-INCREMENTAL.md. Tests: supabase/tests/ops_ontology_refresh_incremental.*.sql
--
-- What it adds
--   private.ops_ontology_refresh_state   one row per org: the input fingerprint and watermark last applied
--   private.ops_ontology_refresh_runs    one row per call: trigger, status, runtime, lag, result or error
--   public.ops_ontology_refresh_incremental_service(org, trigger, force, job_id)
--       service_role only. Called by the Core job `ontology_refresh` (hourly timer and owner manual refresh).
--
-- How a call behaves
--   1. A per-org transaction advisory lock is TRIED, never waited for. A second trigger while one is running
--      answers status='busy' and does no work: concurrent triggers coalesce into the one that holds the lock.
--   2. The input fingerprint is an md5 over every object and link the v2 views would materialize for the org
--      (keys plus a hash of each property set). The watermark is the newest observed_at among those inputs.
--      Hashing the inputs, not trusting updated_at triggers, also catches deletes and FK edits.
--   3. Same fingerprint as the last applied run and not forced: status='unchanged', no writes to the graph,
--      no lineage. Any number of changes since the last run are applied once, together, by the next run.
--   4. Otherwise private.ops_ontology_graph_v2_refresh(org) runs inside a sub-block. On success the new
--      fingerprint and watermark are stored. On failure the sub-block rolls back every graph write, the stored
--      fingerprint stays where it was, the error is recorded, and status='failed' is returned, so the next run
--      (or the job's retry) resumes from the last good cursor.
--   Runtime (ms) and lag are recorded on every applied run. Lag is the seconds from the oldest unapplied input
--   change to the moment it was applied, read from the inputs' observed_at (lag_basis='observed_at'). When no
--   input carries a newer timestamp (a delete, or a source table whose updated_at is not maintained by a
--   trigger), lag is the upper bound since the inputs were last known current (lag_basis='last_check').

begin;

do $guard$
begin
  if to_regprocedure('private.ops_ontology_graph_v2_refresh(uuid)') is null
     or to_regclass('private.ops_ontology_graph_v2_objects') is null
     or to_regclass('private.ops_ontology_graph_v2_links') is null then
    raise exception 'ops_ontology_refresh_incremental_v1 needs ontology graph v2 (supabase/pending/20261125010000_ops_ontology_graph_v2.sql) first'
      using errcode = '55000';
  end if;
end
$guard$;

create table if not exists private.ops_ontology_refresh_state (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  input_fingerprint text,
  input_watermark timestamptz,
  input_objects integer not null default 0,
  input_links integer not null default 0,
  last_status text not null default 'never'
    check (last_status in ('never','applied','unchanged','failed')),
  last_checked_at timestamptz,
  last_applied_at timestamptz,
  last_runtime_ms integer,
  last_lag_seconds numeric,
  consecutive_failures integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now()
);

create table if not exists private.ops_ontology_refresh_runs (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.orgs(id) on delete cascade,
  trigger text not null check (trigger in ('hourly','manual','test')),
  job_id uuid,
  forced boolean not null default false,
  status text not null check (status in ('applied','unchanged','failed','busy')),
  started_at timestamptz not null,
  finished_at timestamptz not null,
  runtime_ms integer not null,
  lag_seconds numeric,
  lag_basis text check (lag_basis in ('observed_at','last_check','none')),
  input_fingerprint text,
  input_watermark timestamptz,
  previous_fingerprint text,
  result jsonb,
  error text
);
create index if not exists ops_ontology_refresh_runs_org_started_idx
  on private.ops_ontology_refresh_runs (org_id, started_at desc);

alter table private.ops_ontology_refresh_state enable row level security;
alter table private.ops_ontology_refresh_runs enable row level security;
revoke all on private.ops_ontology_refresh_state, private.ops_ontology_refresh_runs from public, anon, authenticated;
grant select on private.ops_ontology_refresh_state, private.ops_ontology_refresh_runs to service_role;

create or replace function private.ops_ontology_refresh_input_cursor(p_org uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with o as (
    select type_key, object_key, md5(coalesce(properties::text, '')) as h, observed_at
    from private.ops_ontology_graph_v2_objects where org_id = p_org
  ), l as (
    select link_key, source_type_key, source_object_key, target_type_key, target_object_key,
           md5(coalesce(properties::text, '')) as h
    from private.ops_ontology_graph_v2_links where org_id = p_org
  )
  select jsonb_build_object(
    'fingerprint', md5(
      coalesce((select string_agg(type_key || ':' || object_key || ':' || h, '|' order by type_key, object_key) from o), '')
      || '#' ||
      coalesce((select string_agg(link_key || ':' || source_type_key || ':' || source_object_key || '>' || target_type_key || ':' || target_object_key || ':' || h,
                                  '|' order by link_key, source_object_key, target_object_key) from l), '')),
    'watermark', (select max(observed_at) from o),
    'objects', (select count(*) from o),
    'links', (select count(*) from l)
  );
$$;

create or replace function public.ops_ontology_refresh_incremental_service(
  p_org uuid,
  p_trigger text default 'hourly',
  p_force boolean default false,
  p_job_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_started timestamptz := clock_timestamp();
  v_finished timestamptz;
  v_state private.ops_ontology_refresh_state%rowtype;
  v_cursor jsonb;
  v_fp text;
  v_wm timestamptz;
  v_first_pending timestamptz;
  v_result jsonb;
  v_status text;
  v_error text;
  v_lag numeric;
  v_lag_basis text;
  v_runtime integer;
begin
  if p_org is null or not exists (select 1 from public.orgs o where o.id = p_org) then
    raise exception 'ops_ontology_refresh_incremental_service needs an existing org id' using errcode = '22023';
  end if;
  if p_trigger is null or p_trigger not in ('hourly','manual','test') then
    raise exception 'trigger must be hourly, manual or test' using errcode = '22023';
  end if;

  -- Coalesce concurrent triggers: never queue behind a running refresh for the same org.
  if not pg_try_advisory_xact_lock(hashtext('ops_ontology_refresh_incremental'), hashtext(p_org::text)) then
    v_finished := clock_timestamp();
    insert into private.ops_ontology_refresh_runs(org_id, trigger, job_id, forced, status, started_at, finished_at, runtime_ms)
    values (p_org, p_trigger, p_job_id, coalesce(p_force,false), 'busy', v_started, v_finished,
            greatest(0, (extract(epoch from (v_finished - v_started)) * 1000)::integer));
    return jsonb_build_object('schema','ops-ontology-refresh/v1','org_id',p_org,'status','busy','coalesced',true);
  end if;

  insert into private.ops_ontology_refresh_state(org_id) values (p_org) on conflict (org_id) do nothing;
  select * into v_state from private.ops_ontology_refresh_state where org_id = p_org for update;

  v_cursor := private.ops_ontology_refresh_input_cursor(p_org);
  v_fp := v_cursor->>'fingerprint';
  v_wm := (v_cursor->>'watermark')::timestamptz;

  if not coalesce(p_force,false) and v_state.last_status <> 'never' and v_state.input_fingerprint = v_fp then
    v_status := 'unchanged';
    v_finished := clock_timestamp();
    v_runtime := greatest(0, (extract(epoch from (v_finished - v_started)) * 1000)::integer);
    update private.ops_ontology_refresh_state
       set last_status = case when last_status = 'failed' then 'failed' else 'unchanged' end,
           last_checked_at = v_finished, updated_at = now()
     where org_id = p_org;
    insert into private.ops_ontology_refresh_runs(org_id, trigger, job_id, forced, status, started_at, finished_at, runtime_ms,
                                                  lag_seconds, input_fingerprint, input_watermark, previous_fingerprint)
    values (p_org, p_trigger, p_job_id, false, v_status, v_started, v_finished, v_runtime, 0, v_fp, v_wm, v_state.input_fingerprint);
    return jsonb_build_object('schema','ops-ontology-refresh/v1','org_id',p_org,'status',v_status,
                              'runtime_ms',v_runtime,'lag_seconds',0,'input_watermark',v_wm,
                              'objects',(v_cursor->>'objects')::int,'links',(v_cursor->>'links')::int);
  end if;

  -- The oldest input change not yet applied: lag is measured from it to the moment it lands.
  select min(observed_at) into v_first_pending
  from private.ops_ontology_graph_v2_objects
  where org_id = p_org and (v_state.input_watermark is null or observed_at > v_state.input_watermark);

  begin
    v_result := private.ops_ontology_graph_v2_refresh(p_org);
    v_status := 'applied';
  exception when others then
    -- every graph write made inside this block is rolled back; the cursor is not advanced
    v_status := 'failed';
    v_error := left(sqlstate || ': ' || sqlerrm, 500);
  end;

  v_finished := clock_timestamp();
  v_runtime := greatest(0, (extract(epoch from (v_finished - v_started)) * 1000)::integer);

  if v_status = 'applied' then
    if v_first_pending is not null then
      v_lag := round(extract(epoch from (v_finished - v_first_pending))::numeric, 3); v_lag_basis := 'observed_at';
    elsif v_state.last_checked_at is not null then
      v_lag := round(extract(epoch from (v_finished - v_state.last_checked_at))::numeric, 3); v_lag_basis := 'last_check';
    else
      v_lag := null; v_lag_basis := 'none';
    end if;
    update private.ops_ontology_refresh_state
       set input_fingerprint = v_fp, input_watermark = v_wm,
           input_objects = (v_cursor->>'objects')::int, input_links = (v_cursor->>'links')::int,
           last_status = 'applied', last_checked_at = v_finished, last_applied_at = v_finished,
           last_runtime_ms = v_runtime, last_lag_seconds = v_lag,
           consecutive_failures = 0, last_error = null, updated_at = now()
     where org_id = p_org;
  else
    update private.ops_ontology_refresh_state
       set last_status = 'failed', last_checked_at = v_finished,
           consecutive_failures = consecutive_failures + 1, last_error = v_error, updated_at = now()
     where org_id = p_org;
  end if;

  insert into private.ops_ontology_refresh_runs(org_id, trigger, job_id, forced, status, started_at, finished_at, runtime_ms,
                                                lag_seconds, lag_basis, input_fingerprint, input_watermark, previous_fingerprint, result, error)
  values (p_org, p_trigger, p_job_id, coalesce(p_force,false), v_status, v_started, v_finished, v_runtime,
          v_lag, v_lag_basis, v_fp, v_wm, v_state.input_fingerprint, v_result, v_error);

  return jsonb_build_object('schema','ops-ontology-refresh/v1','org_id',p_org,'status',v_status,
                            'runtime_ms',v_runtime,'lag_seconds',v_lag,'lag_basis',v_lag_basis,'input_watermark',v_wm,
                            'objects',(v_cursor->>'objects')::int,'links',(v_cursor->>'links')::int,
                            'result',v_result,'error',v_error);
end
$$;

create or replace function public.ops_ontology_refresh_status_service(p_org uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'state', (select to_jsonb(s) - 'input_fingerprint' from private.ops_ontology_refresh_state s where s.org_id = p_org),
    'recent_runs', coalesce((select jsonb_agg(to_jsonb(r) - 'input_fingerprint' - 'previous_fingerprint' - 'result' order by r.started_at desc)
                             from (select * from private.ops_ontology_refresh_runs where org_id = p_org order by started_at desc limit 24) r), '[]'::jsonb)
  );
$$;

revoke all on function private.ops_ontology_refresh_input_cursor(uuid) from public, anon, authenticated;
revoke all on function public.ops_ontology_refresh_incremental_service(uuid, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.ops_ontology_refresh_status_service(uuid) from public, anon, authenticated;
grant execute on function public.ops_ontology_refresh_incremental_service(uuid, text, boolean, uuid) to service_role;
grant execute on function public.ops_ontology_refresh_status_service(uuid) to service_role;

commit;
