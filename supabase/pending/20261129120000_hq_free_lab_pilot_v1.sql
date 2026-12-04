-- HQ free lab, cohort pilots and owner operations v1 (PENDING: not applied to production).
--
-- Contract: docs/design/equity-uprise-building/HQ-FUNNEL-LAB-PILOT.md. Requires, in order:
-- 20261103182544_learning_evidence_v1.sql (learning_lab_sessions, learning_evidence_events),
-- 20261002061056_action_network_gamification_v1.sql (action_cohorts, action_cohort_members),
-- the tenancy tables (orgs, m_people, m_auth_user_links, control_audit, leads) and
-- supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql.
--
-- What this adds, and what it reuses instead of copying:
--
--   hq_lab_runs            a thin index over a learner's learning_lab_sessions row for an HQ lab: which lab and
--                          version, which pilot cohort (if assigned), the acquisition source, and the automated
--                          rubric suggestion. The evidence itself stays in learning_evidence_events (hash-chained,
--                          append-only); nothing here copies it.
--   hq_lab_report_shares   a learner's own, revocable link to a REDACTED report. Only the SHA-256 of the link
--                          secret is stored; the Worker never shows evidence through it.
--   hq_pilot_settings      the owner's pilot pricing and seat limits. One row. No price is invented: a null
--                          price means quotes are typed by the owner and checkout stays off.
--   hq_pilot_requests      a partner's booking request (schools, workforce programs, repair shops) and its
--                          states inquiry -> quoted -> accepted -> scheduled (or declined / cancelled). The contact
--                          is also written to public.leads (the CRM); this row keeps the structured booking.
--   hq_pilot_cohorts       a scheduled pilot: its partner org (public.orgs), its cohort (public.action_cohorts),
--                          the lab assigned, the seat limit and the facilitator. Seats are action_cohort_members
--                          rows (the one cohort membership store), granted only through hq_pilot_grant_seat.
--   hq_lab_grades          a facilitator's grade against a versioned rubric. Append-only; the latest row counts.
--   hq_lab_completions     an internal completion record issued from a grade. Never a credential.
--
-- Not added: no auth, no second cohort store, no second audit ledger (control_audit), no second analytics store
-- (funnel events are rows in public.events), no payment table (Stripe Checkout + the existing reconciler hold
-- money; a request keeps only the checkout session id and its verified state).
--
-- Written by Worker `mccluster` with the service role. RLS: a learner reads their own runs, shares, grades and
-- completions; a facilitator reads their own cohorts through hq_is_pilot_facilitator(); anon reads nothing;
-- nobody writes from a client. Idempotent: safe to run twice.

-- ---------------------------------------------------------------------------
-- Pilot settings (owner-configurable; no invented default price)
-- ---------------------------------------------------------------------------
create table if not exists public.hq_pilot_settings (
  id boolean primary key default true check (id),
  price_per_seat_cents integer check (price_per_seat_cents is null or price_per_seat_cents between 100 and 10000000),
  currency text not null default 'usd' check (currency ~ '^[a-z]{3}$'),
  seat_min integer not null default 1 check (seat_min between 1 and 1000),
  seat_max integer not null default 30 check (seat_max between 1 and 1000),
  checkout_enabled boolean not null default false,
  live_charges_enabled boolean not null default false,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  constraint hq_pilot_settings_seats check (seat_min <= seat_max),
  -- checkout can only be switched on once a price exists
  constraint hq_pilot_settings_checkout_needs_price check (not checkout_enabled or price_per_seat_cents is not null)
);
insert into public.hq_pilot_settings (id) values (true) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Pilot booking requests
-- ---------------------------------------------------------------------------
create table if not exists public.hq_pilot_requests (
  id uuid primary key default gen_random_uuid(),
  org_name text not null check (char_length(org_name) between 2 and 160),
  org_type text not null check (org_type in ('school', 'workforce_program', 'repair_shop', 'other')),
  contact_name text not null check (char_length(contact_name) between 2 and 120),
  contact_email text not null check (contact_email ~ '^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,24}$'),
  contact_phone text check (contact_phone is null or contact_phone ~ '^[0-9 +().-]{7,32}$'),
  seat_count integer not null check (seat_count between 1 and 1000),
  preferred_start date,
  schedule_notes text check (schedule_notes is null or char_length(schedule_notes) <= 1000),
  equipment_loan_interest boolean not null default false,
  equipment_notes text check (equipment_notes is null or char_length(equipment_notes) <= 1000),
  source text not null default 'direct' check (source ~ '^[a-z0-9_-]{1,40}$'),
  requester_user_id uuid references auth.users(id) on delete set null,
  lead_id uuid,
  status text not null default 'inquiry'
    check (status in ('inquiry', 'quoted', 'accepted', 'scheduled', 'declined', 'cancelled')),
  quote_seat_count integer check (quote_seat_count is null or quote_seat_count between 1 and 1000),
  quote_total_cents integer check (quote_total_cents is null or quote_total_cents between 100 and 100000000),
  quote_currency text check (quote_currency is null or quote_currency ~ '^[a-z]{3}$'),
  quote_note text check (quote_note is null or char_length(quote_note) <= 1000),
  quote_token_sha256 text unique check (quote_token_sha256 is null or quote_token_sha256 ~ '^[0-9a-f]{64}$'),
  quoted_at timestamptz,
  quoted_by uuid references auth.users(id),
  accepted_at timestamptz,
  scheduled_at timestamptz,
  pilot_cohort_id uuid,
  payment_status text not null default 'none' check (payment_status in ('none', 'checkout_open', 'paid')),
  checkout_session_id text check (checkout_session_id is null or checkout_session_id ~ '^cs_(test|live)_[A-Za-z0-9]{8,200}$'),
  payment_livemode boolean,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hq_pilot_requests_quote_complete check (
    (status in ('inquiry', 'declined', 'cancelled'))
    or (quote_total_cents is not null and quote_seat_count is not null and quote_currency is not null
        and quote_token_sha256 is not null and quoted_at is not null and quoted_by is not null)),
  constraint hq_pilot_requests_accept_complete check (status not in ('accepted', 'scheduled') or accepted_at is not null),
  constraint hq_pilot_requests_schedule_complete check (status <> 'scheduled' or (scheduled_at is not null and pilot_cohort_id is not null)),
  constraint hq_pilot_requests_paid_complete check ((payment_status = 'paid') = (paid_at is not null)),
  constraint hq_pilot_requests_session_when_open check (payment_status = 'none' or checkout_session_id is not null)
);
create index if not exists hq_pilot_requests_status on public.hq_pilot_requests (status, created_at desc);
create index if not exists hq_pilot_requests_email_recent on public.hq_pilot_requests (lower(contact_email), created_at desc);

-- The state machine. A quote may be revised while it is only quoted; once accepted, the money and seats in it
-- never change; a paid request never loses its payment; declined, cancelled and scheduled are ends.
create or replace function public.hq_pilot_request_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  allowed text[];
begin
  if tg_op = 'DELETE' then
    raise exception 'pilot requests are not deleted' using errcode = '42501';
  end if;
  if new.id <> old.id or new.created_at <> old.created_at or new.contact_email <> old.contact_email
     or new.org_name <> old.org_name or new.source <> old.source then
    raise exception 'a pilot request keeps who asked and where they came from' using errcode = '42501';
  end if;
  if new.status <> old.status then
    allowed := case old.status
      when 'inquiry' then array['quoted', 'declined', 'cancelled']
      when 'quoted' then array['accepted', 'declined', 'cancelled']
      when 'accepted' then array['scheduled', 'cancelled']
      else array[]::text[]
    end;
    if not (new.status = any(allowed)) then
      raise exception 'a pilot request cannot go from % to %', old.status, new.status using errcode = '22023';
    end if;
  end if;
  if old.status in ('accepted', 'scheduled') and (new.quote_total_cents is distinct from old.quote_total_cents
     or new.quote_seat_count is distinct from old.quote_seat_count or new.quote_currency is distinct from old.quote_currency) then
    raise exception 'an accepted quote does not change' using errcode = '42501';
  end if;
  if old.payment_status = 'paid' and (new.payment_status <> 'paid' or new.checkout_session_id is distinct from old.checkout_session_id
     or new.paid_at is distinct from old.paid_at or new.payment_livemode is distinct from old.payment_livemode) then
    raise exception 'a paid request keeps its payment' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists hq_pilot_request_guard on public.hq_pilot_requests;
create trigger hq_pilot_request_guard before update or delete on public.hq_pilot_requests
  for each row execute function public.hq_pilot_request_guard();

-- ---------------------------------------------------------------------------
-- Scheduled pilots: partner org + cohort + lab + seats + facilitator
-- ---------------------------------------------------------------------------
create table if not exists public.hq_pilot_cohorts (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique references public.hq_pilot_requests(id) on delete restrict,
  org_id uuid not null references public.orgs(id) on delete restrict,
  cohort_id uuid not null unique references public.action_cohorts(id) on delete restrict,
  lab_id text not null check (lab_id ~ '^[a-z][a-z0-9-]{2,63}$'),
  lab_version text not null check (lab_version ~ '^\d+\.\d+\.\d+$'),
  seat_limit integer not null check (seat_limit between 1 and 1000),
  facilitator_user_id uuid references auth.users(id) on delete set null,
  starts_on date,
  ends_on date,
  status text not null default 'scheduled' check (status in ('scheduled', 'running', 'complete', 'cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create index if not exists hq_pilot_cohorts_facilitator on public.hq_pilot_cohorts (facilitator_user_id);
create index if not exists hq_pilot_cohorts_org on public.hq_pilot_cohorts (org_id);

do $$ begin
  alter table public.hq_pilot_requests
    add constraint hq_pilot_requests_cohort_fk foreign key (pilot_cohort_id) references public.hq_pilot_cohorts(id) on delete restrict;
exception when duplicate_object then null; end $$;

-- A seat is an action_cohort_members row. Granting goes through here so the seat limit holds under concurrency
-- (the pilot row is locked) and a seat is only ever granted to a person with an M Account link.
create or replace function public.hq_pilot_grant_seat(p_pilot uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pilot record;
  person uuid;
  taken integer;
begin
  select id, cohort_id, seat_limit, status into pilot from public.hq_pilot_cohorts where id = p_pilot for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_pilot'); end if;
  if pilot.status = 'cancelled' or pilot.status = 'complete' then return jsonb_build_object('ok', false, 'reason', 'pilot_closed'); end if;
  select m_uid into person from public.m_auth_user_links where auth_user_id = p_user limit 1;
  if person is null then return jsonb_build_object('ok', false, 'reason', 'no_m_account'); end if;
  if exists (select 1 from public.action_cohort_members where cohort_id = pilot.cohort_id and m_uid = person) then
    return jsonb_build_object('ok', true, 'already', true, 'm_uid', person);
  end if;
  select count(*) into taken from public.action_cohort_members where cohort_id = pilot.cohort_id;
  if taken >= pilot.seat_limit then return jsonb_build_object('ok', false, 'reason', 'seats_full', 'seat_limit', pilot.seat_limit); end if;
  insert into public.action_cohort_members (cohort_id, m_uid) values (pilot.cohort_id, person);
  return jsonb_build_object('ok', true, 'already', false, 'm_uid', person, 'seats_taken', taken + 1);
end;
$$;
revoke all on function public.hq_pilot_grant_seat(uuid, uuid) from public, anon, authenticated;
grant execute on function public.hq_pilot_grant_seat(uuid, uuid) to service_role;

-- Revoking a seat removes the cohort membership. The learner's evidence, runs, grades and any completion record
-- stay; the Worker refuses further pilot work from that account on its next call.
create or replace function public.hq_pilot_revoke_seat(p_pilot uuid, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pilot record;
  person uuid;
  removed integer;
begin
  select id, cohort_id into pilot from public.hq_pilot_cohorts where id = p_pilot for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_pilot'); end if;
  select m_uid into person from public.m_auth_user_links where auth_user_id = p_user limit 1;
  if person is null then return jsonb_build_object('ok', false, 'reason', 'no_seat'); end if;
  delete from public.action_cohort_members where cohort_id = pilot.cohort_id and m_uid = person;
  get diagnostics removed = row_count;
  return jsonb_build_object('ok', removed > 0, 'reason', case when removed > 0 then null else 'no_seat' end);
end;
$$;
revoke all on function public.hq_pilot_revoke_seat(uuid, uuid) from public, anon, authenticated;
grant execute on function public.hq_pilot_revoke_seat(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Lab runs (index over learning sessions), report shares, grades, completions
-- ---------------------------------------------------------------------------
create table if not exists public.hq_lab_runs (
  session_id uuid primary key references public.learning_lab_sessions(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  lab_id text not null check (lab_id ~ '^[a-z][a-z0-9-]{2,63}$'),
  lab_version text not null check (lab_version ~ '^\d+\.\d+\.\d+$'),
  pilot_cohort_id uuid references public.hq_pilot_cohorts(id) on delete restrict,
  source text not null default 'direct' check (source ~ '^[a-z0-9_-]{1,40}$'),
  auto_scores jsonb,
  auto_total integer check (auto_total is null or auto_total between 0 and 100),
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
-- one open free run per learner per lab and pilot (resume, never a second session)
create unique index if not exists hq_lab_runs_one_open
  on public.hq_lab_runs (user_id, lab_id, coalesce(pilot_cohort_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where completed_at is null;
create index if not exists hq_lab_runs_pilot on public.hq_lab_runs (pilot_cohort_id) where pilot_cohort_id is not null;

create table if not exists public.hq_lab_report_shares (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.hq_lab_runs(session_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  token_sha256 text not null unique check (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists hq_lab_report_shares_session on public.hq_lab_report_shares (session_id);

create table if not exists public.hq_lab_grades (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.hq_lab_runs(session_id) on delete cascade,
  pilot_cohort_id uuid references public.hq_pilot_cohorts(id) on delete restrict,
  rubric_id text not null check (rubric_id ~ '^[a-z][a-z0-9-]{2,63}$'),
  rubric_version text not null check (rubric_version ~ '^\d+\.\d+\.\d+$'),
  scores jsonb not null check (jsonb_typeof(scores) = 'object'),
  total integer not null check (total between 0 and 100),
  max_total integer not null check (max_total between 1 and 100 and total <= max_total),
  feedback text not null check (char_length(feedback) between 3 and 4000),
  grader_user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists hq_lab_grades_session on public.hq_lab_grades (session_id, created_at desc);

create table if not exists public.hq_lab_completions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique references public.hq_lab_runs(session_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  pilot_cohort_id uuid references public.hq_pilot_cohorts(id) on delete restrict,
  grade_id uuid not null references public.hq_lab_grades(id) on delete restrict,
  lab_id text not null,
  lab_version text not null,
  rubric_version text not null,
  record_sha256 text not null check (record_sha256 ~ '^[0-9a-f]{64}$'),
  issued_by uuid not null references auth.users(id),
  issued_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id),
  check ((revoked_at is null) = (revoked_by is null))
);

-- Grades are history; completions change only by revocation (to_jsonb keeps the comparison per table).
create or replace function public.hq_lab_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  o jsonb := to_jsonb(old);
  n jsonb;
begin
  if tg_op = 'UPDATE' and tg_table_name = 'hq_lab_completions' then
    n := to_jsonb(new);
    if o->>'revoked_at' is null and n->>'revoked_at' is not null
       and (n - 'revoked_at' - 'revoked_by') = (o - 'revoked_at' - 'revoked_by') then
      return new;
    end if;
  end if;
  if tg_op = 'DELETE' and coalesce(current_setting('learning.allow_purge', true), '') = 'on' then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '42501';
end;
$$;
drop trigger if exists hq_lab_grades_append_only on public.hq_lab_grades;
create trigger hq_lab_grades_append_only before update or delete on public.hq_lab_grades
  for each row execute function public.hq_lab_append_only();
drop trigger if exists hq_lab_completions_append_only on public.hq_lab_completions;
create trigger hq_lab_completions_append_only before update or delete on public.hq_lab_completions
  for each row execute function public.hq_lab_append_only();

-- A share can only be revoked, never re-armed or moved to another report.
create or replace function public.hq_lab_share_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then raise exception 'report shares are revoked, not deleted' using errcode = '42501'; end if;
  if new.id <> old.id or new.session_id <> old.session_id or new.user_id <> old.user_id
     or new.token_sha256 <> old.token_sha256 or new.created_at <> old.created_at
     or (old.revoked_at is not null and new.revoked_at is distinct from old.revoked_at) then
    raise exception 'a report share can only be revoked, once' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists hq_lab_share_guard on public.hq_lab_report_shares;
create trigger hq_lab_share_guard before update or delete on public.hq_lab_report_shares
  for each row execute function public.hq_lab_share_guard();

-- ---------------------------------------------------------------------------
-- RLS: own rows for learners, assigned cohorts for facilitators, nothing for anon, no client writes
-- ---------------------------------------------------------------------------
create or replace function public.hq_is_pilot_facilitator(p_pilot uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_pilot is not null and exists (
    select 1 from public.hq_pilot_cohorts c
    where c.id = p_pilot and c.facilitator_user_id = (select auth.uid()) and c.status <> 'cancelled'
  )
$$;
revoke all on function public.hq_is_pilot_facilitator(uuid) from public, anon;
grant execute on function public.hq_is_pilot_facilitator(uuid) to authenticated, service_role;

alter table public.hq_pilot_settings enable row level security;
alter table public.hq_pilot_settings force row level security;
alter table public.hq_pilot_requests enable row level security;
alter table public.hq_pilot_requests force row level security;
alter table public.hq_pilot_cohorts enable row level security;
alter table public.hq_pilot_cohorts force row level security;
alter table public.hq_lab_runs enable row level security;
alter table public.hq_lab_runs force row level security;
alter table public.hq_lab_report_shares enable row level security;
alter table public.hq_lab_report_shares force row level security;
alter table public.hq_lab_grades enable row level security;
alter table public.hq_lab_grades force row level security;
alter table public.hq_lab_completions enable row level security;
alter table public.hq_lab_completions force row level security;

drop policy if exists hq_lab_runs_read on public.hq_lab_runs;
create policy hq_lab_runs_read on public.hq_lab_runs for select to authenticated
  using (user_id = (select auth.uid()) or (select public.hq_is_pilot_facilitator(pilot_cohort_id)));
drop policy if exists hq_lab_shares_read on public.hq_lab_report_shares;
create policy hq_lab_shares_read on public.hq_lab_report_shares for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists hq_lab_grades_read on public.hq_lab_grades;
create policy hq_lab_grades_read on public.hq_lab_grades for select to authenticated
  using (exists (select 1 from public.hq_lab_runs r where r.session_id = hq_lab_grades.session_id and r.user_id = (select auth.uid()))
         or (select public.hq_is_pilot_facilitator(pilot_cohort_id)));
drop policy if exists hq_lab_completions_read on public.hq_lab_completions;
create policy hq_lab_completions_read on public.hq_lab_completions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.hq_is_pilot_facilitator(pilot_cohort_id)));
drop policy if exists hq_pilot_cohorts_read on public.hq_pilot_cohorts;
create policy hq_pilot_cohorts_read on public.hq_pilot_cohorts for select to authenticated
  using (facilitator_user_id = (select auth.uid()));

revoke all on table public.hq_pilot_settings, public.hq_pilot_requests, public.hq_pilot_cohorts, public.hq_lab_runs,
  public.hq_lab_report_shares, public.hq_lab_grades, public.hq_lab_completions from public, anon, authenticated;
grant select on table public.hq_pilot_cohorts, public.hq_lab_runs, public.hq_lab_report_shares, public.hq_lab_grades,
  public.hq_lab_completions to authenticated;
grant select, insert, update on table public.hq_pilot_settings, public.hq_pilot_requests, public.hq_pilot_cohorts,
  public.hq_lab_runs, public.hq_lab_report_shares, public.hq_lab_grades, public.hq_lab_completions to service_role;

comment on table public.hq_pilot_requests is 'Equity Uprise HQ cohort pilot booking requests and their quote/accept/schedule states. The contact also lands in public.leads. Contract: docs/design/equity-uprise-building/HQ-FUNNEL-LAB-PILOT.md.';
comment on table public.hq_lab_runs is 'Index over learning_lab_sessions for HQ labs. Evidence stays in learning_evidence_events.';
comment on table public.hq_lab_completions is 'Internal Equity Uprise completion record issued from a facilitator grade. Never a certification or credential.';
