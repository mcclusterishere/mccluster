-- Behaviour of supabase/pending/20261129180000_creator_studio_daw_v1.sql, as the real API roles. Never production.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-0000000da0a1', 'owner@test.invalid'),
  ('00000000-0000-4000-8000-0000000da0b1', 'member@test.invalid'),
  ('00000000-0000-4000-8000-0000000da0c1', 'stranger@test.invalid');
insert into public.creator_studio_projects(id, title, synthetic, created_by)
  values ('00000000-0000-4000-8000-0000000da001', 'DAW test project', true, '00000000-0000-4000-8000-0000000da0a1');
insert into public.creator_studio_project_members(project_id, user_id, role, granted_by) values
  ('00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-0000000da0a1', 'owner', '00000000-0000-4000-8000-0000000da0a1'),
  ('00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-0000000da0b1', 'participant', '00000000-0000-4000-8000-0000000da0a1');
insert into public.creator_studio_sessions(project_id, version, session, session_sha256, saved_by)
  values ('00000000-0000-4000-8000-0000000da001', 1, '{"tempo":90}', repeat('a', 64), '00000000-0000-4000-8000-0000000da0b1');
do $$ begin
  insert into public.creator_studio_sessions(project_id, version, session, session_sha256, saved_by)
    values ('00000000-0000-4000-8000-0000000da001', 1, '{"tempo":91}', repeat('b', 64), '00000000-0000-4000-8000-0000000da0b1');
  raise exception 'FAIL: two sessions with one version number';
exception when unique_violation then null; end $$;
do $$ begin
  update public.creator_studio_sessions set session = '{"tempo":1}' where version = 1;
  raise exception 'FAIL: a saved session was overwritten';
exception when insufficient_privilege then null; end $$;
insert into public.creator_studio_assets(id, project_id, kind, label, storage_path, content_type, byte_size, created_by) values
  ('00000000-0000-4000-8000-0000000da011', '00000000-0000-4000-8000-0000000da001', 'master', 'Mix', '00000000-0000-4000-8000-0000000da001/00000000-0000-4000-8000-0000000da011.wav', 'audio/wav', 100, '00000000-0000-4000-8000-0000000da0b1');
do $$ begin
  update public.creator_studio_assets set storage_path = '00000000-0000-4000-8000-0000000da001/00000000-0000-4000-8000-0000000da099.wav' where id = '00000000-0000-4000-8000-0000000da011';
  raise exception 'FAIL: an asset changed its file';
exception when insufficient_privilege then null; end $$;
update public.creator_studio_assets set status = 'ready', finalized_at = now(), byte_size = 120, sha256 = repeat('c', 64) where id = '00000000-0000-4000-8000-0000000da011';
do $$ begin
  update public.creator_studio_assets set status = 'pending', finalized_at = null where id = '00000000-0000-4000-8000-0000000da011';
  raise exception 'FAIL: a ready asset went back';
exception when insufficient_privilege then null; end $$;
insert into public.creator_studio_review_notes(project_id, asset_id, at_ms, body, author_id)
  values ('00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-0000000da011', 32000, 'Vocal too loud here', '00000000-0000-4000-8000-0000000da0a1');
insert into public.creator_studio_release_requests(id, project_id, master_asset_id, title, requested_by)
  values ('00000000-0000-4000-8000-0000000da021', '00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-0000000da011', 'Test single', '00000000-0000-4000-8000-0000000da0b1');
do $$ begin
  update public.creator_studio_release_requests set status = 'published', decided_at = now(), creator_track_id = gen_random_uuid() where id = '00000000-0000-4000-8000-0000000da021';
  raise exception 'FAIL: published without approval';
exception when invalid_parameter_value then null; end $$;
update public.creator_studio_release_requests set status = 'approved', decided_at = now(), decided_by = '00000000-0000-4000-8000-0000000da0a1' where id = '00000000-0000-4000-8000-0000000da021';
-- release consent: only the recorder of a ready take; withdrawn once; never deleted (owner decision 2026-11-29)
insert into public.creator_studio_takes(id, project_id, created_by, label, consent_version, consent_statement_sha256, consented_at, storage_path, content_type, byte_size, status, finalized_at)
  values ('00000000-0000-4000-8000-0000000da031', '00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-0000000da0b1', 'Take',
          'hq-booth-test-take-v1', repeat('a', 64), now(), '00000000-0000-4000-8000-0000000da001/00000000-0000-4000-8000-0000000da031.webm', 'audio/webm', 10, 'ready', now());
do $$ begin
  insert into public.creator_studio_take_release_consents(take_id, project_id, user_id, consent_version, consent_statement_sha256)
    values ('00000000-0000-4000-8000-0000000da031', '00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-0000000da0a1', 'hq-studio-release-v1', repeat('d', 64));
  raise exception 'FAIL: someone other than the recorder consented to release';
exception when insufficient_privilege then null; end $$;
insert into public.creator_studio_take_release_consents(take_id, project_id, user_id, consent_version, consent_statement_sha256)
  values ('00000000-0000-4000-8000-0000000da031', '00000000-0000-4000-8000-0000000da001', '00000000-0000-4000-8000-0000000da0b1', 'hq-studio-release-v1', repeat('d', 64));
do $$ begin
  update public.creator_studio_take_release_consents set consent_version = 'other' where take_id = '00000000-0000-4000-8000-0000000da031';
  raise exception 'FAIL: a release consent was rewritten';
exception when insufficient_privilege then null; end $$;
update public.creator_studio_take_release_consents set withdrawn_at = now() where take_id = '00000000-0000-4000-8000-0000000da031';
do $$ begin
  update public.creator_studio_take_release_consents set withdrawn_at = null where take_id = '00000000-0000-4000-8000-0000000da031';
  raise exception 'FAIL: a withdrawn release consent came back';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from public.creator_studio_take_release_consents where take_id = '00000000-0000-4000-8000-0000000da031';
  raise exception 'FAIL: a release consent was deleted';
exception when insufficient_privilege then null; end $$;
set local role authenticated;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000da0b1","role":"authenticated"}', true); end $$;
do $$ begin
  if (select count(*) from public.creator_studio_sessions) <> 1 then raise exception 'FAIL: member cannot read the session'; end if;
  if (select count(*) from public.creator_studio_assets) <> 1 then raise exception 'FAIL: member cannot read the master'; end if;
  if (select count(*) from public.creator_studio_review_notes) <> 1 then raise exception 'FAIL: member cannot read notes'; end if;
  if (select count(*) from public.creator_studio_take_release_consents) <> 1 then raise exception 'FAIL: member cannot read release consents'; end if;
end $$;
do $$ begin
  insert into public.creator_studio_review_notes(project_id, session_version, at_ms, body, author_id)
    values ('00000000-0000-4000-8000-0000000da001', 1, 0, 'client write', '00000000-0000-4000-8000-0000000da0b1');
  raise exception 'FAIL: a client wrote a note';
exception when insufficient_privilege then null; end $$;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000da0c1","role":"authenticated"}', true); end $$;
do $$ begin
  if exists (select 1 from public.creator_studio_sessions) or exists (select 1 from public.creator_studio_assets)
     or exists (select 1 from public.creator_studio_release_requests) or exists (select 1 from public.creator_studio_take_release_consents) then raise exception 'FAIL: a stranger reads project rows'; end if;
end $$;
reset role;
update public.creator_studio_project_members set revoked_at = now(), revoked_by = '00000000-0000-4000-8000-0000000da0a1' where user_id = '00000000-0000-4000-8000-0000000da0b1';
set local role authenticated;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000da0b1","role":"authenticated"}', true); end $$;
do $$ begin
  if exists (select 1 from public.creator_studio_assets) then raise exception 'FAIL: a revoked member still reads assets'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
  perform 1 from public.creator_studio_sessions;
  raise exception 'FAIL: anon reached sessions';
exception when insufficient_privilege then null; end $$;
reset role;
rollback;
\echo creator studio daw behaviour: ok
