-- Behaviour of supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.sql.
-- Run after: ops_ontology_graph_v2.stub.sql, the v1 ontology migration, the v2 pending file,
-- ops_ontology_graph_v2.behaviour.sql (which leaves fixture rows behind), then the incremental pending file.
-- Disposable database only. Every check raises on failure.
do $t$
declare
  house constant uuid := '00000000-0000-4000-8000-000000000001';
  tenant constant uuid := '00000000-0000-4000-8000-000000000002';
  res jsonb; n integer; n2 integer; fp text; lineage_before integer; ok boolean;
begin
  -- 1. first call applies and records runtime, lag and a cursor
  res := public.ops_ontology_refresh_incremental_service(house, 'test', false, null);
  if res->>'status' <> 'applied' then raise exception 'first run should apply: %', res; end if;
  if (res->>'runtime_ms') is null then raise exception 'runtime not recorded: %', res; end if;
  select input_fingerprint into fp from private.ops_ontology_refresh_state where org_id = house;
  if fp is null then raise exception 'fingerprint not stored'; end if;

  -- 2. idempotency: nothing changed, nothing written to the graph or lineage
  select count(*) into lineage_before from public.ops_ontology_lineage where org_id = house;
  res := public.ops_ontology_refresh_incremental_service(house, 'hourly', false, null);
  if res->>'status' <> 'unchanged' then raise exception 'second run should be unchanged: %', res; end if;
  res := public.ops_ontology_refresh_incremental_service(house, 'hourly', false, null);
  if res->>'status' <> 'unchanged' then raise exception 'third run should be unchanged: %', res; end if;
  select count(*) into n from public.ops_ontology_lineage where org_id = house;
  if n <> lineage_before then raise exception 'unchanged runs wrote lineage (% -> %)', lineage_before, n; end if;

  -- 3. coalescing: three edits between runs land in ONE applied run
  update public.out_companies set name = 'Shiloh Church (renamed 1)' where org_id = house and domain = 'shiloh.example';
  update public.out_companies set name = 'Shiloh Church (renamed 2)' where org_id = house and domain = 'shiloh.example';
  update public.work_orders set title = 'Full coverage weekend v2' where org_id = house;
  res := public.ops_ontology_refresh_incremental_service(house, 'hourly', false, null);
  if res->>'status' <> 'applied' then raise exception 'edits should apply: %', res; end if;
  if (res #>> '{result,objects,changed}')::int < 2 then raise exception 'expected company and order synced: %', res; end if;
  -- the stub has no updated_at triggers, so lag falls back to the bound since the inputs were last checked
  if (res->>'lag_seconds') is null or res->>'lag_basis' <> 'last_check' then raise exception 'lag not recorded for an applied change: %', res; end if;
  -- an insert carries a fresh observed_at, so its lag is measured from the change itself
  insert into public.work_tasks(org_id, title) values (house, 'Fresh task');
  res := public.ops_ontology_refresh_incremental_service(house, 'hourly', false, null);
  if res->>'status' <> 'applied' or res->>'lag_basis' <> 'observed_at' then raise exception 'insert lag basis wrong: %', res; end if;
  select count(*) into n from private.ops_ontology_refresh_runs where org_id = house and status = 'applied';
  if n <> 3 then raise exception 'expected exactly 3 applied runs, got %', n; end if;

  -- 4. a delete changes the cursor even though no updated_at moved
  delete from public.work_tasks where org_id = house and title = 'Dangling';
  res := public.ops_ontology_refresh_incremental_service(house, 'hourly', false, null);
  if res->>'status' <> 'applied' then raise exception 'delete should be detected: %', res; end if;

  -- 5. failure then resume: the graph and the cursor stay put, the error is recorded, the next run catches up
  alter function private.ops_ontology_graph_v2_refresh(uuid) rename to ops_ontology_graph_v2_refresh_real;
  execute $f$create function private.ops_ontology_graph_v2_refresh(p_org uuid) returns jsonb language plpgsql as
    $b$ begin
      update public.ops_ontology_objects set display_name = 'HALF WRITTEN' where org_id = p_org;
      raise exception 'simulated refresh failure';
    end $b$$f$;
  select input_fingerprint into fp from private.ops_ontology_refresh_state where org_id = house;
  update public.work_projects set title = 'Shiloh anniversary (edited)' where org_id = house;
  res := public.ops_ontology_refresh_incremental_service(house, 'hourly', false, null);
  if res->>'status' <> 'failed' then raise exception 'expected failed: %', res; end if;
  if not exists (select 1 from private.ops_ontology_refresh_state where org_id = house and input_fingerprint = fp
                 and last_status = 'failed' and consecutive_failures = 1 and last_error like '%simulated refresh failure%') then
    raise exception 'failure did not keep the cursor or record the error';
  end if;
  if exists (select 1 from public.ops_ontology_objects where org_id = house and display_name = 'HALF WRITTEN') then
    raise exception 'a failed run left partial graph writes';
  end if;
  drop function private.ops_ontology_graph_v2_refresh(uuid);
  alter function private.ops_ontology_graph_v2_refresh_real(uuid) rename to ops_ontology_graph_v2_refresh;
  res := public.ops_ontology_refresh_incremental_service(house, 'hourly', false, null);
  if res->>'status' <> 'applied' then raise exception 'resume should apply: %', res; end if;
  if not exists (select 1 from public.ops_ontology_objects where org_id = house and type_key = 'project'
                 and display_name = 'Shiloh anniversary (edited)') then
    raise exception 'resume did not apply the change made before the failure';
  end if;
  if not exists (select 1 from private.ops_ontology_refresh_state where org_id = house and consecutive_failures = 0 and last_error is null) then
    raise exception 'resume did not clear the failure';
  end if;

  -- 6. owner manual refresh may force a run when nothing changed
  res := public.ops_ontology_refresh_incremental_service(house, 'manual', true, null);
  if res->>'status' <> 'applied' then raise exception 'forced manual run should apply: %', res; end if;
  if (res #>> '{result,objects,new}')::int <> 0 or (res #>> '{result,objects,changed}')::int <> 0 then
    raise exception 'forced run on unchanged input should change nothing: %', res;
  end if;

  -- 7. org isolation: the tenant has its own cursor; refreshing it does not touch the house state
  select count(*) into n from private.ops_ontology_refresh_runs where org_id = house;
  res := public.ops_ontology_refresh_incremental_service(tenant, 'hourly', false, null);
  if res->>'status' <> 'applied' then raise exception 'tenant first run should apply: %', res; end if;
  select count(*) into n2 from private.ops_ontology_refresh_runs where org_id = house;
  if n <> n2 then raise exception 'tenant run wrote a house run row'; end if;

  -- 8. bad input refused
  begin
    perform public.ops_ontology_refresh_incremental_service(gen_random_uuid(), 'hourly', false, null);
    raise exception 'unknown org accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.ops_ontology_refresh_incremental_service(house, 'every_job', false, null);
    raise exception 'unknown trigger accepted';
  exception when sqlstate '22023' then null;
  end;

  -- 9. browser roles cannot call or read it
  if has_function_privilege('anon', 'public.ops_ontology_refresh_incremental_service(uuid,text,boolean,uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.ops_ontology_refresh_incremental_service(uuid,text,boolean,uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.ops_ontology_refresh_status_service(uuid)', 'execute')
     or has_table_privilege('authenticated', 'private.ops_ontology_refresh_runs', 'select') then
    raise exception 'browser roles can reach the refresh';
  end if;
  if not has_function_privilege('service_role', 'public.ops_ontology_refresh_incremental_service(uuid,text,boolean,uuid)', 'execute') then
    raise exception 'service_role cannot call the refresh';
  end if;

  -- 10. status read hides the fingerprint and returns recent runs
  res := public.ops_ontology_refresh_status_service(house);
  if res #> '{state,input_fingerprint}' is not null then raise exception 'status leaks fingerprint'; end if;
  if jsonb_array_length(res->'recent_runs') < 5 then raise exception 'status runs missing: %', res; end if;

  raise notice 'ops_ontology_refresh_incremental behaviour: all checks passed';
end
$t$;
