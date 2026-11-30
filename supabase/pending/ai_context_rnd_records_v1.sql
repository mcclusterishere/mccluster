-- AI CONTEXT R&D RECORDS v1 (pending name ai_context_rnd_records_v1): the Research & Development tracker.
-- PENDING ONLY. Never applied to production. Owner approval required before any apply, and only after
-- ai_context_workstreams_v1 (supabase/migrations/20261124164529_ai_context_workstreams_v1.sql), whose helpers and
-- table this file extends. Rollback: ai_context_rnd_records_v1.rollback.sql.
-- Proof before apply (disposable database only): scripts/ai-context-rnd-records-sql-check.mjs.
-- Contract: docs/control-plane/RND-TRACKER.md.
--
-- Why an extension of workstreams and not a new tracker: a workstream already says where a line of work stands
-- (branch, head commit, pull request, next step) with the plane's credential and transcript refusal and owner
-- verification. An R&D record adds what an experiment needs on top: the hypothesis, how it is tested, what was
-- expected and observed, the evidence, the decision, and, kept apart from the result, whether the feature was
-- implemented and released. A record may link to a workstream by key; it never copies one.
--
-- What it creates, all additive:
--   ai_context.rnd_records             one row per (org, record key). RLS on, no policy, no grants: like every
--                                      ai_context table it is reachable only through the functions below.
--   ai_context.rnd_*                   private helpers (evidence references, private-path refusal, json shape).
--   public.ops_rnd_record_upsert/_list SECURITY DEFINER, search_path pinned, EXECUTE for service_role only.
--
-- What the database decides, whatever the caller says:
--   * only an owner member of the house organization (public.org_members, role owner) may read or write;
--     agents and services are refused, so this is an owner-only surface end to end;
--   * the experiment result (result_status) and the feature's implementation and release are separate fields;
--     a result is never inferred from a release or the other way round;
--   * 'verified' and 'failed' need an observed result and at least one evidence reference;
--   * a feature is 'released' only once implementation_status is 'implemented';
--   * text and evidence refuse credentials, transcripts and private filesystem paths (/Users/…, /home/…, ~/…,
--     file:, C:\…); evidence is a reference (https link, repo path, commit, pull request, or a named local
--     receipt), never a copy of a photo, coordinates, a voice sample or a file.
begin;
set local lock_timeout = '5s';

do $guard$
begin
  if to_regclass('ai_context.workstreams') is null
     or to_regprocedure('ai_context.workstream_text(text, text, integer, boolean)') is null
     or to_regprocedure('ai_context.workstream_provenance(uuid, jsonb)') is null
     or to_regprocedure('ai_context.workstream_require_house(uuid)') is null then
    raise exception 'ai_context_rnd_records_v1 needs ai_context_workstreams_v1 applied first; nothing changed' using errcode = '55000';
  end if;
end $guard$;

-- ---------------------------------------------------------------- helpers

create or replace function ai_context.rnd_looks_private_path(p_value text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_value, '') ~* '(^|[\s"''(=:])(/Users/|/home/|/private/|/Volumes/|/var/folders/|~/|file:|[A-Z]:\\)';
$$;

create or replace function ai_context.rnd_text(p_field text, p_value text, p_max integer, p_required boolean default false)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := ai_context.workstream_text(p_field, p_value, p_max, p_required);
begin
  if ai_context.rnd_looks_private_path(v) then
    raise exception 'refusing a private filesystem path in % (use a project-safe reference)', p_field using errcode = '22023';
  end if;
  return v;
end;
$$;

create or replace function ai_context.rnd_choice(p_field text, p_value text, p_allowed text[], p_default text)
returns text language plpgsql immutable set search_path = '' as $$
declare v text := coalesce(nullif(btrim(coalesce(p_value, '')), ''), p_default);
begin
  if not (v = any (p_allowed)) then
    raise exception '% must be one of %', p_field, array_to_string(p_allowed, ', ') using errcode = '22023';
  end if;
  return v;
end;
$$;

-- Evidence is a list of references: [{ "label": "…", "ref": "…" }]. A reference is an https link, or a tagged
-- project-safe pointer: repo:<path>, commit:<sha>, pr:<number>, doc:<name>, receipt:<name>, test:<name>.
create or replace function ai_context.rnd_evidence(p_value jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v jsonb := coalesce(p_value, '[]'::jsonb);
  item jsonb;
  out jsonb := '[]'::jsonb;
  v_ref text;
begin
  if jsonb_typeof(v) <> 'array' then raise exception 'evidence must be an array' using errcode = '22023'; end if;
  if jsonb_array_length(v) > 20 then raise exception 'evidence holds at most 20 references' using errcode = '22001'; end if;
  for item in select * from jsonb_array_elements(v) loop
    if jsonb_typeof(item) <> 'object' or exists (select 1 from jsonb_object_keys(item) k where k not in ('label', 'ref')) then
      raise exception 'each evidence item is { label, ref }' using errcode = '22023';
    end if;
    v_ref := ai_context.rnd_text('evidence.ref', item->>'ref', 300, true);
    if v_ref !~ '^(https://[^\s]+|(repo|commit|pr|doc|receipt|test):[A-Za-z0-9._/#:@+-]{1,255})$' or v_ref ~ '\.\.' then
      raise exception 'evidence.ref must be an https link or repo:, commit:, pr:, doc:, receipt:, test: reference' using errcode = '22023';
    end if;
    out := out || jsonb_build_array(jsonb_build_object('label', ai_context.rnd_text('evidence.label', item->>'label', 160, true), 'ref', v_ref));
  end loop;
  return out;
end;
$$;

-- ---------------------------------------------------------------- table

create table if not exists ai_context.rnd_records (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  record_key text not null check (record_key ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  title text not null check (length(title) between 1 and 200),
  hypothesis text not null check (length(hypothesis) between 1 and 2000),
  owner_device text check (length(owner_device) <= 200),
  branch text check (length(branch) <= 200),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{7,40}$'),
  workstream_id uuid references ai_context.workstreams(id) on delete set null,
  test_procedure text check (length(test_procedure) <= 4000),
  expected_result text check (length(expected_result) <= 2000),
  observed_result text check (length(observed_result) <= 4000),
  -- The experiment's outcome. Nothing here says whether anything shipped.
  result_status text not null default 'pending'
    check (result_status in ('idea', 'pending', 'running', 'verified', 'failed', 'inconclusive')),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) <= 20),
  decision text check (length(decision) <= 2000),
  next_step text check (length(next_step) <= 2000),
  -- The feature's delivery, separate from the result above.
  implementation_status text not null default 'not_started'
    check (implementation_status in ('not_started', 'prototype', 'in_progress', 'implemented', 'abandoned')),
  release_status text not null default 'not_released'
    check (release_status in ('not_released', 'preview', 'staging', 'released', 'rolled_back')),
  fixture boolean not null default false,
  sensitivity text not null default 'internal' check (sensitivity in ('public', 'internal', 'confidential', 'restricted')),
  created_by jsonb not null default '{}'::jsonb,
  updated_by jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, record_key),
  constraint rnd_records_result_needs_evidence
    check (result_status not in ('verified', 'failed') or (observed_result is not null and jsonb_array_length(evidence) > 0)),
  constraint rnd_records_release_needs_implementation
    check (release_status in ('not_released', 'rolled_back') or implementation_status = 'implemented')
);
create index if not exists ai_context_rnd_records_list_idx on ai_context.rnd_records (org_id, result_status, updated_at desc);
alter table ai_context.rnd_records enable row level security;

create or replace function ai_context.rnd_json(p_row ai_context.rnd_records)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', p_row.record_key, 'title', p_row.title, 'hypothesis', p_row.hypothesis, 'owner_device', p_row.owner_device,
    'branch', p_row.branch, 'commit', p_row.commit_sha,
    'workstream', (select w.workstream_key from ai_context.workstreams w where w.id = p_row.workstream_id),
    'test_procedure', p_row.test_procedure, 'expected_result', p_row.expected_result, 'observed_result', p_row.observed_result,
    'result_status', p_row.result_status, 'evidence', p_row.evidence, 'decision', p_row.decision, 'next_step', p_row.next_step,
    'implementation_status', p_row.implementation_status, 'release_status', p_row.release_status,
    'fixture', p_row.fixture, 'sensitivity', p_row.sensitivity,
    'created_at', p_row.created_at, 'updated_at', p_row.updated_at);
$$;

-- The owner check every entry point runs: the house organization, and an owner member of it.
create or replace function ai_context.rnd_require_owner(p_org uuid, p_provenance jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare v jsonb;
begin
  perform ai_context.workstream_require_house(p_org);
  v := ai_context.workstream_provenance(p_org, p_provenance);
  if v->>'actor_kind' <> 'owner' then
    raise exception 'R&D records are owner-only' using errcode = '42501';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------- entry points

create or replace function public.ops_rnd_record_upsert(p_org uuid, p_record jsonb, p_provenance jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_prov jsonb := ai_context.rnd_require_owner(p_org, p_provenance);
  r jsonb := coalesce(p_record, '{}'::jsonb);
  cur ai_context.rnd_records;
  v_key text;
  v_ws uuid;
  v_row ai_context.rnd_records;
begin
  if jsonb_typeof(r) <> 'object' then raise exception 'record must be an object' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_object_keys(r) k where k not in (
      'id', 'title', 'hypothesis', 'owner_device', 'branch', 'commit', 'workstream', 'test_procedure', 'expected_result',
      'observed_result', 'result_status', 'evidence', 'decision', 'next_step', 'implementation_status', 'release_status',
      'fixture', 'sensitivity')) then
    raise exception 'record carries an unknown field' using errcode = '22023';
  end if;
  v_key := ai_context.rnd_text('id', r->>'id', 63, true);
  if v_key !~ '^[a-z0-9][a-z0-9-]{1,62}$' then raise exception 'id must match ^[a-z0-9][a-z0-9-]{1,62}$' using errcode = '22023'; end if;
  select * into cur from ai_context.rnd_records where org_id = p_org and record_key = v_key for update;
  if not found and (select count(*) from ai_context.rnd_records where org_id = p_org) >= 1000 then
    raise exception 'R&D record limit reached' using errcode = '54000';
  end if;
  if r ? 'workstream' and nullif(r->>'workstream', '') is not null then
    select w.id into v_ws from ai_context.workstreams w where w.org_id = p_org and w.workstream_key = r->>'workstream';
    if v_ws is null then raise exception 'workstream % is not checkpointed in this organization', r->>'workstream' using errcode = '23503'; end if;
  end if;

  -- A field the caller leaves out keeps its current value; a field sent as null clears it.
  insert into ai_context.rnd_records as t (
    org_id, record_key, title, hypothesis, owner_device, branch, commit_sha, workstream_id, test_procedure, expected_result,
    observed_result, result_status, evidence, decision, next_step, implementation_status, release_status, fixture, sensitivity,
    created_by, updated_by)
  values (
    p_org, v_key,
    ai_context.rnd_text('title', case when r ? 'title' then r->>'title' else cur.title end, 200, true),
    ai_context.rnd_text('hypothesis', case when r ? 'hypothesis' then r->>'hypothesis' else cur.hypothesis end, 2000, true),
    ai_context.rnd_text('owner_device', case when r ? 'owner_device' then r->>'owner_device' else cur.owner_device end, 200),
    ai_context.rnd_text('branch', case when r ? 'branch' then r->>'branch' else cur.branch end, 200),
    lower(ai_context.rnd_text('commit', case when r ? 'commit' then r->>'commit' else cur.commit_sha end, 40)),
    case when r ? 'workstream' then v_ws else cur.workstream_id end,
    ai_context.rnd_text('test_procedure', case when r ? 'test_procedure' then r->>'test_procedure' else cur.test_procedure end, 4000),
    ai_context.rnd_text('expected_result', case when r ? 'expected_result' then r->>'expected_result' else cur.expected_result end, 2000),
    ai_context.rnd_text('observed_result', case when r ? 'observed_result' then r->>'observed_result' else cur.observed_result end, 4000),
    ai_context.rnd_choice('result_status', case when r ? 'result_status' then r->>'result_status' else cur.result_status end,
      array['idea', 'pending', 'running', 'verified', 'failed', 'inconclusive'], 'pending'),
    ai_context.rnd_evidence(case when r ? 'evidence' then r->'evidence' else coalesce(cur.evidence, '[]'::jsonb) end),
    ai_context.rnd_text('decision', case when r ? 'decision' then r->>'decision' else cur.decision end, 2000),
    ai_context.rnd_text('next_step', case when r ? 'next_step' then r->>'next_step' else cur.next_step end, 2000),
    ai_context.rnd_choice('implementation_status', case when r ? 'implementation_status' then r->>'implementation_status' else cur.implementation_status end,
      array['not_started', 'prototype', 'in_progress', 'implemented', 'abandoned'], 'not_started'),
    ai_context.rnd_choice('release_status', case when r ? 'release_status' then r->>'release_status' else cur.release_status end,
      array['not_released', 'preview', 'staging', 'released', 'rolled_back'], 'not_released'),
    case when r ? 'fixture' then coalesce((r->>'fixture')::boolean, false) else coalesce(cur.fixture, false) end,
    ai_context.rnd_choice('sensitivity', case when r ? 'sensitivity' then r->>'sensitivity' else cur.sensitivity end,
      array['public', 'internal', 'confidential', 'restricted'], 'internal'),
    v_prov, v_prov)
  on conflict (org_id, record_key) do update set
    title = excluded.title, hypothesis = excluded.hypothesis, owner_device = excluded.owner_device, branch = excluded.branch,
    commit_sha = excluded.commit_sha, workstream_id = excluded.workstream_id, test_procedure = excluded.test_procedure,
    expected_result = excluded.expected_result, observed_result = excluded.observed_result, result_status = excluded.result_status,
    evidence = excluded.evidence, decision = excluded.decision, next_step = excluded.next_step,
    implementation_status = excluded.implementation_status, release_status = excluded.release_status, fixture = excluded.fixture,
    sensitivity = excluded.sensitivity, updated_by = excluded.updated_by, updated_at = now()
  returning * into v_row;
  return jsonb_build_object('schema', 'mccluster-rnd-record/1', 'created', cur.id is null, 'record', ai_context.rnd_json(v_row));
end;
$$;

-- p_filter: { result_status?, implementation_status?, release_status?, q? }; newest first.
create or replace function public.ops_rnd_record_list(p_org uuid, p_provenance jsonb, p_filter jsonb default '{}'::jsonb, p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  f jsonb := coalesce(p_filter, '{}'::jsonb);
  v_limit integer := least(200, greatest(1, coalesce(p_limit, 100)));
  v_rows jsonb;
  v_total integer;
  v_counts jsonb;
begin
  perform ai_context.rnd_require_owner(p_org, p_provenance);
  if jsonb_typeof(f) <> 'object' or exists (select 1 from jsonb_object_keys(f) k where k not in ('result_status', 'implementation_status', 'release_status', 'q')) then
    raise exception 'filter accepts result_status, implementation_status, release_status, q' using errcode = '22023';
  end if;
  with hits as (
    select * from ai_context.rnd_records t
     where t.org_id = p_org
       and (f->>'result_status' is null or t.result_status = f->>'result_status')
       and (f->>'implementation_status' is null or t.implementation_status = f->>'implementation_status')
       and (f->>'release_status' is null or t.release_status = f->>'release_status')
       and (f->>'q' is null or t.title ilike '%' || left(f->>'q', 100) || '%' or t.hypothesis ilike '%' || left(f->>'q', 100) || '%')
  )
  select count(*), coalesce((select jsonb_agg(ai_context.rnd_json(h) order by h.updated_at desc) from (select * from hits order by updated_at desc limit v_limit) h), '[]'::jsonb)
    into v_total, v_rows from hits;
  select coalesce(jsonb_object_agg(result_status, n), '{}'::jsonb) into v_counts
    from (select result_status, count(*) n from ai_context.rnd_records where org_id = p_org group by result_status) c;
  return jsonb_build_object('schema', 'mccluster-rnd-list/1', 'total', v_total, 'records', v_rows, 'result_counts', v_counts);
end;
$$;

-- ---------------------------------------------------------------- privileges
revoke all on ai_context.rnd_records from public, anon, authenticated, service_role;
revoke all on function ai_context.rnd_looks_private_path(text) from public, anon, authenticated, service_role;
revoke all on function ai_context.rnd_text(text, text, integer, boolean) from public, anon, authenticated, service_role;
revoke all on function ai_context.rnd_choice(text, text, text[], text) from public, anon, authenticated, service_role;
revoke all on function ai_context.rnd_evidence(jsonb) from public, anon, authenticated, service_role;
revoke all on function ai_context.rnd_json(ai_context.rnd_records) from public, anon, authenticated, service_role;
revoke all on function ai_context.rnd_require_owner(uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.ops_rnd_record_upsert(uuid, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.ops_rnd_record_list(uuid, jsonb, jsonb, integer) from public, anon, authenticated;
grant execute on function public.ops_rnd_record_upsert(uuid, jsonb, jsonb) to service_role;
grant execute on function public.ops_rnd_record_list(uuid, jsonb, jsonb, integer) to service_role;

commit;
