-- Disposable Postgres only. Drops only staging-owned telemetry objects, not
-- canonical jobs, grants, RLS or unrelated triggers.
begin;
do $guard$
begin
  if current_setting('mcccluster.staging_job_lifecycle', true) is distinct from 'disposable' then
    raise exception 'Disposable lifecycle staging guard failed';
  end if;
end;
$guard$;
drop trigger if exists ops_job_lifecycle_stage_transition on public.ops_agent_jobs;
drop function if exists ops_job_lifecycle_stage.observe_transition();
drop function if exists ops_job_lifecycle_stage.record_execution(uuid, uuid, text, text);
drop table if exists ops_job_lifecycle_stage.terminals;
drop table if exists ops_job_lifecycle_stage.attempts;
drop schema if exists ops_job_lifecycle_stage;
commit;
