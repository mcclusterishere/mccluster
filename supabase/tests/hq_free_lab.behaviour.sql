-- Behaviour of supabase/pending/20261129120000_hq_free_lab_pilot_v1.sql, as the real API roles.
-- Run by scripts/test-hq-free-lab-db.sh in a throwaway database. Never production.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-00000000f0a1', 'owner@test.invalid'),
  ('00000000-0000-4000-8000-00000000f0b1', 'learner-a@test.invalid'),
  ('00000000-0000-4000-8000-00000000f0b2', 'learner-b@test.invalid'),
  ('00000000-0000-4000-8000-00000000f0c1', 'facilitator-a@test.invalid'),
  ('00000000-0000-4000-8000-00000000f0c2', 'facilitator-b@test.invalid'),
  ('00000000-0000-4000-8000-00000000f0d1', 'no-m-account@test.invalid');
insert into public.m_people(id) values
  ('00000000-0000-4000-8000-0000000e0b01'), ('00000000-0000-4000-8000-0000000e0b02');
insert into public.m_auth_user_links(auth_user_id, m_uid) values
  ('00000000-0000-4000-8000-00000000f0b1', '00000000-0000-4000-8000-0000000e0b01'),
  ('00000000-0000-4000-8000-00000000f0b2', '00000000-0000-4000-8000-0000000e0b02');
insert into public.orgs(id, slug, name, kind) values
  ('00000000-0000-4000-8000-0000000a0001', 'pilot-org-a', 'Fictional School A', 'business'),
  ('00000000-0000-4000-8000-0000000a0002', 'pilot-org-b', 'Fictional Repair Shop B', 'business');
insert into public.action_cohorts(id, name, status) values
  ('00000000-0000-4000-8000-0000000c0001', '[PILOT] A', 'active'),
  ('00000000-0000-4000-8000-0000000c0002', '[PILOT] B', 'active');

-- 0. settings: one row, no invented price, checkout cannot be on without a price
do $$ begin
  if (select count(*) from public.hq_pilot_settings) <> 1 then raise exception 'FAIL: settings row missing'; end if;
  if (select price_per_seat_cents from public.hq_pilot_settings) is not null then raise exception 'FAIL: a default price was invented'; end if;
  if (select checkout_enabled or live_charges_enabled from public.hq_pilot_settings) then raise exception 'FAIL: checkout or live charges on by default'; end if;
end $$;
do $$ begin
  update public.hq_pilot_settings set checkout_enabled = true;
  raise exception 'FAIL: checkout switched on without a price';
exception when check_violation then null; end $$;
do $$ begin
  insert into public.hq_pilot_settings(id) values (false);
  raise exception 'FAIL: a second settings row';
exception when check_violation then null; end $$;

-- 1. a request moves inquiry -> quoted -> accepted -> scheduled only, and a quote needs its money and token
insert into public.hq_pilot_requests(id, org_name, org_type, contact_name, contact_email, seat_count, source)
  values ('00000000-0000-4000-8000-0000000e0001', 'Fictional School A', 'school', 'Pat Example', 'pat@school-a.invalid.test', 12, 'tour');
do $$ begin
  update public.hq_pilot_requests set status = 'accepted', accepted_at = now() where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: inquiry jumped to accepted';
exception when invalid_parameter_value or check_violation then null; end $$;
do $$ begin
  update public.hq_pilot_requests set status = 'quoted' where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: quoted without an amount';
exception when check_violation then null; end $$;
update public.hq_pilot_requests set status = 'quoted', quote_seat_count = 12, quote_total_cents = 120000, quote_currency = 'usd',
  quote_token_sha256 = repeat('b', 64), quoted_at = now(), quoted_by = '00000000-0000-4000-8000-00000000f0a1'
  where id = '00000000-0000-4000-8000-0000000e0001';
update public.hq_pilot_requests set quote_total_cents = 110000 where id = '00000000-0000-4000-8000-0000000e0001';
update public.hq_pilot_requests set status = 'accepted', accepted_at = now() where id = '00000000-0000-4000-8000-0000000e0001';
do $$ begin
  update public.hq_pilot_requests set quote_total_cents = 1000 where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: an accepted quote changed';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update public.hq_pilot_requests set contact_email = 'someone-else@x.invalid.test' where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: who asked was rewritten';
exception when insufficient_privilege then null; end $$;
do $$ begin
  update public.hq_pilot_requests set status = 'scheduled', scheduled_at = now() where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: scheduled without a pilot cohort';
exception when check_violation then null; end $$;
-- payment: once paid, it stays paid with the same session
update public.hq_pilot_requests set payment_status = 'checkout_open', checkout_session_id = 'cs_test_abcdefgh12345678' where id = '00000000-0000-4000-8000-0000000e0001';
update public.hq_pilot_requests set payment_status = 'paid', paid_at = now(), payment_livemode = false where id = '00000000-0000-4000-8000-0000000e0001';
do $$ begin
  update public.hq_pilot_requests set payment_status = 'none', paid_at = null where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: a paid request lost its payment';
exception when insufficient_privilege then null; end $$;
do $$ begin
  delete from public.hq_pilot_requests where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: a request was deleted';
exception when insufficient_privilege then null; end $$;

-- 2. pilots: org A and org B, each with a facilitator; seats only through the grant function, within the limit
insert into public.hq_pilot_cohorts(id, request_id, org_id, cohort_id, lab_id, lab_version, seat_limit, facilitator_user_id, created_by) values
  ('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-0000000e0001', '00000000-0000-4000-8000-0000000a0001',
   '00000000-0000-4000-8000-0000000c0001', 'diagnose-bench-07', '1.0.0', 1, '00000000-0000-4000-8000-00000000f0c1', '00000000-0000-4000-8000-00000000f0a1'),
  ('00000000-0000-4000-8000-0000000f0002', null, '00000000-0000-4000-8000-0000000a0002',
   '00000000-0000-4000-8000-0000000c0002', 'diagnose-bench-07', '1.0.0', 5, '00000000-0000-4000-8000-00000000f0c2', '00000000-0000-4000-8000-00000000f0a1');
update public.hq_pilot_requests set status = 'scheduled', scheduled_at = now(), pilot_cohort_id = '00000000-0000-4000-8000-0000000f0001'
  where id = '00000000-0000-4000-8000-0000000e0001';
do $$ begin
  update public.hq_pilot_requests set status = 'cancelled' where id = '00000000-0000-4000-8000-0000000e0001';
  raise exception 'FAIL: a scheduled request moved again';
exception when invalid_parameter_value then null; end $$;
do $$
declare r jsonb;
begin
  r := public.hq_pilot_grant_seat('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-00000000f0b1');
  if not (r->>'ok')::boolean then raise exception 'FAIL: first seat refused: %', r; end if;
  r := public.hq_pilot_grant_seat('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-00000000f0b1');
  if not (r->>'already')::boolean then raise exception 'FAIL: granting twice was not idempotent: %', r; end if;
  r := public.hq_pilot_grant_seat('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-00000000f0b2');
  if r->>'reason' <> 'seats_full' then raise exception 'FAIL: seat limit not enforced: %', r; end if;
  r := public.hq_pilot_grant_seat('00000000-0000-4000-8000-0000000f0002', '00000000-0000-4000-8000-00000000f0d1');
  if r->>'reason' <> 'no_m_account' then raise exception 'FAIL: a seat without an M Account: %', r; end if;
  r := public.hq_pilot_grant_seat('00000000-0000-4000-8000-0000000f0002', '00000000-0000-4000-8000-00000000f0b2');
  if not (r->>'ok')::boolean then raise exception 'FAIL: org B seat refused: %', r; end if;
end $$;

-- 3. runs, grades, completions, shares (learner A in pilot A, learner B in pilot B)
insert into public.learning_lab_sessions(id, user_id, pack_id, pack_version, scenario_id) values
  ('00000000-0000-4000-8000-0000005e0001', '00000000-0000-4000-8000-00000000f0b1', 'hq-free-lab', '1.0.0', 'HQ-DIAGNOSE-BENCH-07-V1'),
  ('00000000-0000-4000-8000-0000005e0002', '00000000-0000-4000-8000-00000000f0b2', 'hq-free-lab', '1.0.0', 'HQ-DIAGNOSE-BENCH-07-V1');
insert into public.hq_lab_runs(session_id, user_id, lab_id, lab_version, pilot_cohort_id) values
  ('00000000-0000-4000-8000-0000005e0001', '00000000-0000-4000-8000-00000000f0b1', 'diagnose-bench-07', '1.0.0', '00000000-0000-4000-8000-0000000f0001'),
  ('00000000-0000-4000-8000-0000005e0002', '00000000-0000-4000-8000-00000000f0b2', 'diagnose-bench-07', '1.0.0', '00000000-0000-4000-8000-0000000f0002');
do $$ begin
  insert into public.learning_lab_sessions(id, user_id, pack_id, pack_version, scenario_id) values
    ('00000000-0000-4000-8000-0000005e0003', '00000000-0000-4000-8000-00000000f0b1', 'hq-free-lab', '1.0.0', 'HQ-DIAGNOSE-BENCH-07-V1');
  insert into public.hq_lab_runs(session_id, user_id, lab_id, lab_version, pilot_cohort_id) values
    ('00000000-0000-4000-8000-0000005e0003', '00000000-0000-4000-8000-00000000f0b1', 'diagnose-bench-07', '1.0.0', '00000000-0000-4000-8000-0000000f0001');
  raise exception 'FAIL: a second open run for the same lab and pilot';
exception when unique_violation then null; end $$;
insert into public.hq_lab_grades(id, session_id, pilot_cohort_id, rubric_id, rubric_version, scores, total, max_total, feedback, grader_user_id) values
  ('00000000-0000-4000-8000-0000006a0001', '00000000-0000-4000-8000-0000005e0001', '00000000-0000-4000-8000-0000000f0001', 'hq-diagnose-rubric', '1.0.0',
   '{"evidence":3,"diagnosis":3,"fix":3,"efficiency":2}', 11, 12, 'Strong evidence trail.', '00000000-0000-4000-8000-00000000f0c1'),
  ('00000000-0000-4000-8000-0000006a0002', '00000000-0000-4000-8000-0000005e0002', '00000000-0000-4000-8000-0000000f0002', 'hq-diagnose-rubric', '1.0.0',
   '{"evidence":1,"diagnosis":1,"fix":1,"efficiency":0}', 3, 12, 'Ran too many checks.', '00000000-0000-4000-8000-00000000f0c2');
do $$ begin
  update public.hq_lab_grades set total = 12 where id = '00000000-0000-4000-8000-0000006a0001';
  raise exception 'FAIL: a grade was edited';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into public.hq_lab_grades(session_id, rubric_id, rubric_version, scores, total, max_total, feedback, grader_user_id)
    values ('00000000-0000-4000-8000-0000005e0001', 'hq-diagnose-rubric', '1.0.0', '{}', 13, 12, 'Too high', '00000000-0000-4000-8000-00000000f0c1');
  raise exception 'FAIL: a total above the maximum';
exception when check_violation then null; end $$;
insert into public.hq_lab_completions(id, session_id, user_id, pilot_cohort_id, grade_id, lab_id, lab_version, rubric_version, record_sha256, issued_by) values
  ('00000000-0000-4000-8000-0000007c0001', '00000000-0000-4000-8000-0000005e0001', '00000000-0000-4000-8000-00000000f0b1', '00000000-0000-4000-8000-0000000f0001',
   '00000000-0000-4000-8000-0000006a0001', 'diagnose-bench-07', '1.0.0', '1.0.0', repeat('c', 64), '00000000-0000-4000-8000-00000000f0c1');
do $$ begin
  update public.hq_lab_completions set rubric_version = '2.0.0' where id = '00000000-0000-4000-8000-0000007c0001';
  raise exception 'FAIL: a completion record was edited';
exception when insufficient_privilege then null; end $$;
update public.hq_lab_completions set revoked_at = now(), revoked_by = '00000000-0000-4000-8000-00000000f0a1'
  where id = '00000000-0000-4000-8000-0000007c0001';
do $$ begin
  update public.hq_lab_completions set revoked_at = null, revoked_by = null where id = '00000000-0000-4000-8000-0000007c0001';
  raise exception 'FAIL: a revoked completion was restored';
exception when insufficient_privilege then null; end $$;
insert into public.hq_lab_report_shares(id, session_id, user_id, token_sha256) values
  ('00000000-0000-4000-8000-0000008d0001', '00000000-0000-4000-8000-0000005e0001', '00000000-0000-4000-8000-00000000f0b1', repeat('d', 64));
update public.hq_lab_report_shares set revoked_at = now() where id = '00000000-0000-4000-8000-0000008d0001';
do $$ begin
  update public.hq_lab_report_shares set revoked_at = null where id = '00000000-0000-4000-8000-0000008d0001';
  raise exception 'FAIL: a revoked share was re-armed';
exception when insufficient_privilege then null; end $$;

-- 4. RLS as the real roles: learners see their own; facilitators see their own pilot only (cross-org); anon nothing
set local role authenticated;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000f0b1","role":"authenticated"}', true); end $$;
do $$ begin
  if (select count(*) from public.hq_lab_runs) <> 1 then raise exception 'FAIL: learner A does not see exactly their run'; end if;
  if (select count(*) from public.hq_lab_grades) <> 1 then raise exception 'FAIL: learner A does not see exactly their grade'; end if;
  if (select count(*) from public.hq_lab_completions) <> 1 then raise exception 'FAIL: learner A does not see their completion'; end if;
  if (select count(*) from public.hq_pilot_cohorts) <> 0 then raise exception 'FAIL: a learner reads pilot cohorts'; end if;
end $$;
do $$ begin
  perform 1 from public.hq_pilot_requests;
  raise exception 'FAIL: a client read pilot requests';
exception when insufficient_privilege then null; end $$;
do $$ begin
  perform 1 from public.hq_pilot_settings;
  raise exception 'FAIL: a client read pilot settings';
exception when insufficient_privilege then null; end $$;
do $$ begin
  insert into public.hq_lab_report_shares(session_id, user_id, token_sha256)
    values ('00000000-0000-4000-8000-0000005e0001', '00000000-0000-4000-8000-00000000f0b1', repeat('e', 64));
  raise exception 'FAIL: a client created a share';
exception when insufficient_privilege then null; end $$;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000f0c1","role":"authenticated"}', true); end $$;
do $$ begin
  if (select count(*) from public.hq_lab_runs) <> 1 or not exists (select 1 from public.hq_lab_runs where session_id = '00000000-0000-4000-8000-0000005e0001') then
    raise exception 'FAIL: facilitator A does not see exactly pilot A';
  end if;
  if exists (select 1 from public.hq_lab_grades where pilot_cohort_id = '00000000-0000-4000-8000-0000000f0002') then raise exception 'FAIL: facilitator A sees org B grades'; end if;
  if (select count(*) from public.hq_pilot_cohorts) <> 1 then raise exception 'FAIL: facilitator A sees another pilot'; end if;
  if exists (select 1 from public.hq_lab_report_shares) then raise exception 'FAIL: a facilitator sees a learner''s share links'; end if;
end $$;
do $$ begin perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-00000000f0c2","role":"authenticated"}', true); end $$;
do $$ begin
  if exists (select 1 from public.hq_lab_runs where pilot_cohort_id = '00000000-0000-4000-8000-0000000f0001') then raise exception 'FAIL: facilitator B sees org A runs'; end if;
  if exists (select 1 from public.hq_lab_completions where pilot_cohort_id = '00000000-0000-4000-8000-0000000f0001') then raise exception 'FAIL: facilitator B sees org A completions'; end if;
end $$;
reset role;
set local role anon;
do $$ begin
  perform 1 from public.hq_lab_runs;
  raise exception 'FAIL: anon reached lab runs';
exception when insufficient_privilege then null; end $$;
reset role;

-- 5. revoking a seat (deleting the cohort membership) leaves the facilitator's view and the learner's record intact
do $$
declare r jsonb;
begin
  r := public.hq_pilot_revoke_seat('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-00000000f0b1');
  if not (r->>'ok')::boolean then raise exception 'FAIL: seat revoke refused: %', r; end if;
  r := public.hq_pilot_revoke_seat('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-00000000f0b1');
  if r->>'reason' <> 'no_seat' then raise exception 'FAIL: revoking twice: %', r; end if;
end $$;
do $$ begin
  if not exists (select 1 from public.hq_lab_runs where session_id = '00000000-0000-4000-8000-0000005e0001') then raise exception 'FAIL: revoking a seat deleted evidence'; end if;
end $$;
do $$
declare r jsonb;
begin
  r := public.hq_pilot_grant_seat('00000000-0000-4000-8000-0000000f0001', '00000000-0000-4000-8000-00000000f0b2');
  if not (r->>'ok')::boolean then raise exception 'FAIL: a freed seat was not reusable: %', r; end if;
end $$;
rollback;
\echo hq free lab behaviour: ok
