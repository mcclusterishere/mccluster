-- Disposable Postgres only. Not a pending migration or production rollout.
begin;

do $guard$
begin
  if current_setting('mcccluster.staging_job_lifecycle', true) is distinct from 'disposable'
      or to_regclass('public.ops_agent_jobs') is null
      or to_regnamespace('ops_job_lifecycle_stage') is not null then
    raise exception 'Disposable lifecycle staging guard failed';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.ops_agent_jobs'::regclass) then
    raise exception 'Existing job RLS must already be enabled';
  end if;
end;
$guard$;

create schema ops_job_lifecycle_stage;
revoke all on schema ops_job_lifecycle_stage from public, anon, authenticated;
grant usage on schema ops_job_lifecycle_stage to service_role;

-- These are private telemetry, not another source of scheduling authority.
create table ops_job_lifecycle_stage.attempts (
  attempt_id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.ops_agent_jobs(id) on delete cascade,
  org_id uuid not null,
  lease_fingerprint bytea not null, -- one-way lookup; never returned to a reader
  scheduler_attempt integer not null,
  claimed_at timestamptz not null,
  execution_started_at timestamptz,
  execution_ended_at timestamptz,
  lease_closed_at timestamptz,
  next_queue_status text,
  unique (org_id, job_id, lease_fingerprint)
);
create table ops_job_lifecycle_stage.terminals (
  org_id uuid not null,
  job_id uuid not null references public.ops_agent_jobs(id) on delete cascade,
  first_terminal_status text not null,
  first_terminal_at timestamptz not null,
  primary key (org_id, job_id)
);
alter table ops_job_lifecycle_stage.attempts enable row level security;
alter table ops_job_lifecycle_stage.terminals enable row level security;
revoke all on all tables in schema ops_job_lifecycle_stage from public, anon, authenticated, service_role;

create function ops_job_lifecycle_stage.observe_transition() returns trigger
language plpgsql security definer set search_path = pg_catalog as $fn$
declare
  observed_at timestamptz := clock_timestamp();
begin
  if old.status is not distinct from new.status or old.org_id is distinct from new.org_id then
    return null;
  end if;
  if new.status = 'running' and old.status = 'queued' and new.locked_by is not null
      and new.locked_by is distinct from old.locked_by then
    insert into ops_job_lifecycle_stage.attempts
      (org_id, job_id, lease_fingerprint, scheduler_attempt, claimed_at)
    values (new.org_id, new.id, sha256(convert_to(new.locked_by, 'UTF8')), new.attempts, observed_at)
    on conflict (org_id, job_id, lease_fingerprint) do nothing;
  end if;
  if old.status = 'running' and old.locked_by is not null then
    update ops_job_lifecycle_stage.attempts
    set lease_closed_at = observed_at, next_queue_status = new.status
    where org_id = old.org_id and job_id = old.id and lease_fingerprint = sha256(convert_to(old.locked_by, 'UTF8'))
      and lease_closed_at is null;
  end if;
  if new.status in ('done', 'succeeded', 'failed', 'canceled', 'cancelled') then
    insert into ops_job_lifecycle_stage.terminals
      (org_id, job_id, first_terminal_status, first_terminal_at)
    values (new.org_id, new.id, new.status, observed_at)
    on conflict (org_id, job_id) do nothing;
  end if;
  return null;
end;
$fn$;
revoke all on function ops_job_lifecycle_stage.observe_transition() from public, anon, authenticated, service_role;
create trigger ops_job_lifecycle_stage_transition
after update of status on public.ops_agent_jobs
for each row execute function ops_job_lifecycle_stage.observe_transition();

-- Candidate executor hook. Exact active lease is checked under a canonical
-- row lock so it cannot register execution against a different tenant/lease.
-- Call only after DAG preflight, and after actual executor return/throw.
create function ops_job_lifecycle_stage.record_execution(
  p_org uuid, p_job uuid, p_lease text, p_phase text
) returns uuid
language plpgsql security definer set search_path = pg_catalog as $fn$
declare
  v_attempt uuid;
  observed_at timestamptz := clock_timestamp();
begin
  if p_phase is null or p_phase not in ('start', 'end') then
    raise exception 'Unknown execution phase' using errcode = '22023';
  end if;
  perform 1 from public.ops_agent_jobs
    where org_id = p_org and id = p_job and status = 'running' and locked_by = p_lease
    for update;
  if not found then
    return null;
  end if;
  -- Re-read the clock after potentially waiting for the canonical row.
  observed_at := clock_timestamp();
  if p_phase = 'start' then
    update ops_job_lifecycle_stage.attempts
    set execution_started_at = coalesce(execution_started_at, observed_at)
    where org_id = p_org and job_id = p_job and lease_fingerprint = sha256(convert_to(p_lease, 'UTF8')) and lease_closed_at is null
    returning attempt_id into v_attempt;
  else
    update ops_job_lifecycle_stage.attempts
    set execution_ended_at = coalesce(execution_ended_at, greatest(execution_started_at, observed_at))
    where org_id = p_org and job_id = p_job and lease_fingerprint = sha256(convert_to(p_lease, 'UTF8')) and lease_closed_at is null
      and execution_started_at is not null
    returning attempt_id into v_attempt;
  end if;
  return v_attempt;
end;
$fn$;
revoke all on function ops_job_lifecycle_stage.record_execution(uuid, uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function ops_job_lifecycle_stage.record_execution(uuid, uuid, text, text) to service_role;

commit;
