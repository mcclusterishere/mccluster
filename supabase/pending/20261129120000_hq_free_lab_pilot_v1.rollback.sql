-- Rollback for 20261129120000_hq_free_lab_pilot_v1.sql (PENDING).
-- Drops the HQ lab index, report shares, grades, completions, pilot cohorts, requests and settings, and their
-- functions. It does NOT touch the learning evidence (learning_lab_sessions / learning_evidence_events), the cohort
-- seats (action_cohort_members), partner orgs (orgs), the CRM leads or the funnel rows in events: those belong to
-- their own stores and are removed deliberately, if at all.
drop table if exists public.hq_lab_completions;
drop table if exists public.hq_lab_grades;
drop table if exists public.hq_lab_report_shares;
drop table if exists public.hq_lab_runs;
alter table if exists public.hq_pilot_requests drop constraint if exists hq_pilot_requests_cohort_fk;
drop table if exists public.hq_pilot_cohorts;
drop table if exists public.hq_pilot_requests;
drop table if exists public.hq_pilot_settings;
drop function if exists public.hq_pilot_grant_seat(uuid, uuid);
drop function if exists public.hq_pilot_revoke_seat(uuid, uuid);
drop function if exists public.hq_is_pilot_facilitator(uuid);
drop function if exists public.hq_pilot_request_guard();
drop function if exists public.hq_lab_append_only();
drop function if exists public.hq_lab_share_guard();
