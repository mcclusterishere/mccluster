-- Rollback for ai_context_rnd_records_v1. Disposable or owner-approved use only.
-- Refuses while records exist unless the session sets mccluster.rnd_rollback_force = 'on' first, so a rollback
-- never silently discards the owner's R&D history. Leaves ai_context_workstreams_v1 untouched.
begin;
do $guard$
begin
  if to_regclass('ai_context.rnd_records') is not null
     and exists (select 1 from ai_context.rnd_records)
     and coalesce(current_setting('mccluster.rnd_rollback_force', true), '') <> 'on' then
    raise exception 'ai_context.rnd_records holds records; export them or set mccluster.rnd_rollback_force = on' using errcode = '55000';
  end if;
end $guard$;
drop function if exists public.ops_rnd_record_list(uuid, jsonb, jsonb, integer);
drop function if exists public.ops_rnd_record_upsert(uuid, jsonb, jsonb);
drop function if exists ai_context.rnd_require_owner(uuid, jsonb);
drop function if exists ai_context.rnd_json(ai_context.rnd_records);
drop table if exists ai_context.rnd_records;
drop function if exists ai_context.rnd_evidence(jsonb);
drop function if exists ai_context.rnd_choice(text, text, text[], text);
drop function if exists ai_context.rnd_text(text, text, integer, boolean);
drop function if exists ai_context.rnd_looks_private_path(text);
commit;
