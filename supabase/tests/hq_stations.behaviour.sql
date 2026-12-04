-- Behaviour of supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql, as the real API roles.
-- Run by scripts/test-hq-stations-db.sh in a throwaway database. Never production.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'owner@test.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', 'member@test.invalid'),
  ('00000000-0000-4000-8000-0000000000c1', 'stranger@test.invalid');
insert into public.creator_studio_projects(id, title, synthetic, created_by)
  values ('11111111-1111-4111-8111-111111111111', 'Booth test project', true, '00000000-0000-4000-8000-0000000000a1');
insert into public.creator_studio_project_members(project_id, user_id, role, granted_by) values
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-0000000000a1', 'owner', '00000000-0000-4000-8000-0000000000a1'),
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-0000000000b1', 'participant', '00000000-0000-4000-8000-0000000000a1');
insert into public.creator_studio_takes(id, project_id, created_by, label, consent_version, consent_statement_sha256, consented_at, storage_path, content_type, byte_size)
  values ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-0000000000b1', 'Take 1',
          'hq-booth-test-take-v1', repeat('a', 64), now(),
          '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.webm', 'audio/webm', 2048);

-- 0. the takes bucket is private
do $$ begin
  if not exists (select 1 from storage.buckets where id = 'creator-studio-takes' and public = false) then
    raise exception 'FAIL: the takes bucket is missing or public';
  end if;
end $$;

-- 1. a take cannot exist without consent
do $$ begin
  insert into public.creator_studio_takes(project_id, created_by, label, consent_version, consent_statement_sha256, storage_path, content_type, byte_size)
    values ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-0000000000b1', 'No consent', 'hq-booth-test-take-v1', repeat('a', 64),
            '11111111-1111-4111-8111-111111111111/33333333-3333-4333-8333-333333333333.webm', 'audio/webm', 10);
  raise exception 'FAIL: a take without consented_at was accepted';
exception when not_null_violation then null; end $$;

-- 2. pending -> ready once; consent and file never change; never deleted
update public.creator_studio_takes set status = 'ready', finalized_at = now() where id = '22222222-2222-4222-8222-222222222222';
do $$ begin
  update public.creator_studio_takes set consent_version = 'other-v1' where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: consent changed';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update public.creator_studio_takes set status = 'pending', finalized_at = null where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: a ready take went back to pending';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from public.creator_studio_takes where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: a take was deleted';
exception when insufficient_privilege then null; end $$;

-- 3. RLS as the real roles: member reads, stranger reads nothing, anon reads nothing, nobody writes from a client
set local role authenticated;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true); end $$;
do $$ begin
  if (select count(*) from public.creator_studio_takes) <> 1 then raise exception 'FAIL: member cannot read the take'; end if;
  if (select count(*) from public.creator_studio_projects) <> 1 then raise exception 'FAIL: member cannot read the project'; end if;
end $$;
do $$ begin
  insert into public.creator_studio_takes(project_id, created_by, label, consent_version, consent_statement_sha256, consented_at, storage_path, content_type, byte_size)
    values ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-0000000000b1', 'Client write', 'hq-booth-test-take-v1', repeat('a', 64), now(),
            '11111111-1111-4111-8111-111111111111/44444444-4444-4444-8444-444444444444.webm', 'audio/webm', 10);
  raise exception 'FAIL: a client wrote a take';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform 1 from public.hq_station_bindings;
  raise exception 'FAIL: a client read station bindings';
exception when insufficient_privilege then null; end $$;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true); end $$;
do $$ begin
  if (select count(*) from public.creator_studio_takes) <> 0 then raise exception 'FAIL: a stranger read a take'; end if;
  if (select count(*) from public.creator_studio_projects) <> 0 then raise exception 'FAIL: a stranger read the project'; end if;
end $$;
reset role;

-- 4. revocation fails closed
update public.creator_studio_project_members set revoked_at = now(), revoked_by = '00000000-0000-4000-8000-0000000000a1'
  where user_id = '00000000-0000-4000-8000-0000000000b1';
set local role authenticated;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true); end $$;
do $$ begin
  if (select count(*) from public.creator_studio_takes) <> 0 then raise exception 'FAIL: a revoked member still reads takes'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
  perform 1 from public.creator_studio_takes;
  raise exception 'FAIL: anon reached takes';
exception when insufficient_privilege then null; end $$;
reset role;

-- 5. an exercise binding must be synthetic and name a cohort
do $$ begin
  insert into public.hq_station_bindings(station_id, target_kind, target_id, synthetic, bound_by)
    values ('f1-orientation', 'hseep_exercise', gen_random_uuid(), false, '00000000-0000-4000-8000-0000000000a1');
  raise exception 'FAIL: a non-synthetic exercise binding was accepted';
exception when check_violation then null; end $$;
do $$ begin
  insert into public.hq_station_bindings(station_id, target_kind, target_id, bound_by)
    values ('Not A Station', 'creator_studio_project', gen_random_uuid(), '00000000-0000-4000-8000-0000000000a1');
  raise exception 'FAIL: a malformed station id was accepted';
exception when check_violation then null; end $$;
-- 6. consent withdrawal: once, for good; the row stays; other members stop seeing it; the recorder still does
update public.creator_studio_project_members set revoked_at = null, revoked_by = null
  where user_id = '00000000-0000-4000-8000-0000000000b1';
insert into auth.users(id, email) values ('00000000-0000-4000-8000-0000000000d1', 'second@test.invalid');
insert into public.creator_studio_project_members(project_id, user_id, role, granted_by)
  values ('11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-0000000000d1', 'participant', '00000000-0000-4000-8000-0000000000a1');
do $$ begin
  update public.creator_studio_takes set withdrawn_at = now() where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: a withdrawal without status or actor was accepted';
exception when insufficient_privilege or check_violation then null; end $$;
do $$ begin
  update public.creator_studio_takes set status = 'withdrawn', withdrawn_at = now(), withdrawn_by = '00000000-0000-4000-8000-0000000000b1', byte_size = 1
    where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: a withdrawal changed the file size';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update public.creator_studio_takes set status = 'withdrawn', withdrawn_at = now(), withdrawn_by = '00000000-0000-4000-8000-0000000000b1', withdrawal_reason = 'x'
    where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: a one-character withdrawal reason was accepted';
exception when check_violation then null; end $$;
update public.creator_studio_takes set status = 'withdrawn', withdrawn_at = now(), withdrawn_by = '00000000-0000-4000-8000-0000000000b1', withdrawal_reason = 'Changed my mind'
  where id = '22222222-2222-4222-8222-222222222222';
do $$ begin
  update public.creator_studio_takes set status = 'ready', withdrawn_at = null, withdrawn_by = null, withdrawal_reason = null
    where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: a withdrawn take came back';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from public.creator_studio_takes where id = '22222222-2222-4222-8222-222222222222';
  raise exception 'FAIL: a withdrawn take was deleted';
exception when insufficient_privilege then null; end $$;
-- a pending take (upload never finished) can be withdrawn too
insert into public.creator_studio_takes(id, project_id, created_by, label, consent_version, consent_statement_sha256, consented_at, storage_path, content_type, byte_size)
  values ('55555555-5555-4555-8555-555555555555', '11111111-1111-4111-8111-111111111111', '00000000-0000-4000-8000-0000000000d1', 'Take 2',
          'hq-booth-test-take-v1', repeat('a', 64), now(),
          '11111111-1111-4111-8111-111111111111/55555555-5555-4555-8555-555555555555.webm', 'audio/webm', 10);
update public.creator_studio_takes set status = 'withdrawn', withdrawn_at = now(), withdrawn_by = '00000000-0000-4000-8000-0000000000a1', withdrawal_reason = 'On the member''s request'
  where id = '55555555-5555-4555-8555-555555555555';
set local role authenticated;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated"}', true); end $$;
do $$ begin
  if exists (select 1 from public.creator_studio_takes where id = '22222222-2222-4222-8222-222222222222') then
    raise exception 'FAIL: another member still sees a withdrawn take';
  end if;
  if not exists (select 1 from public.creator_studio_takes where id = '55555555-5555-4555-8555-555555555555') then
    raise exception 'FAIL: the recorder cannot see their own withdrawn take';
  end if;
end $$;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', true); end $$;
do $$ begin
  if not exists (select 1 from public.creator_studio_takes where id = '22222222-2222-4222-8222-222222222222' and status = 'withdrawn') then
    raise exception 'FAIL: the recorder cannot see their own withdrawn take';
  end if;
end $$;
reset role;
rollback;
\echo hq stations behaviour: ok
