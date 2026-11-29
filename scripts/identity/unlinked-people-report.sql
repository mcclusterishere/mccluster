-- Unlinked people: owner-only, read-only classification report.
--
-- Run as the service role or the house-org owner in a READ ONLY transaction:
--   begin transaction read only; \i scripts/identity/unlinked-people-report.sql; rollback;
--
-- It never writes, links, merges, or deletes. It returns no personal fields
-- (no names, emails, bios, avatars, URLs, message bodies): only truncated ids,
-- dates, flags, and reference counts. Classification is evidence-based and
-- leaves anything the evidence cannot settle as 'unresolved'.
--
-- Signals per m_people row with no m_auth_user_links row:
--   * platform actor   ops_platform_actors.m_uid (intentional synthetic actor)
--   * creator          music_creator_profiles.m_uid
--   * public surface   network_profiles visibility/discoverable
--   * social history   network_follows both directions
--   * every FK column in public that references m_people(id), counted
--     dynamically so new tables are covered without editing this file
--   * signup evidence  auth.audit_log_entries around the person's created_at

begin transaction read only;

with unlinked as (
  select p.id, p.status, p.created_at
  from public.m_people p
  where not exists (select 1 from public.m_auth_user_links l where l.m_uid = p.id)
),
fk_cols as (
  select c.conrelid::regclass::text as tbl, a.attname as col
  from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
  where c.contype = 'f'
    and c.confrelid = 'public.m_people'::regclass
    and c.connamespace = 'public'::regnamespace
),
refs as (
  select u.id,
         jsonb_object_agg(f.tbl || '.' || f.col, n.cnt) filter (where n.cnt > 0) as fk_references
  from unlinked u
  cross join fk_cols f
  cross join lateral (
    select (xpath('/row/n/text()',
             query_to_xml(format('select count(*) as n from %s where %I = %L', f.tbl, f.col, u.id), false, true, '')
           ))[1]::text::bigint as cnt
  ) n
  group by u.id
),
signals as (
  select u.id,
         left(u.id::text, 8) as ref,
         u.status,
         u.created_at::date as created_on,
         exists (select 1 from public.ops_platform_actors a where a.m_uid = u.id) as platform_actor,
         (select a.enabled from public.ops_platform_actors a where a.m_uid = u.id limit 1) as platform_actor_enabled,
         exists (select 1 from public.music_creator_profiles m where m.m_uid = u.id) as creator_profile,
         (select np.visibility from public.network_profiles np where np.m_uid = u.id) as profile_visibility,
         (select np.discoverable from public.network_profiles np where np.m_uid = u.id) as profile_discoverable,
         (select np.verification_state from public.network_profiles np where np.m_uid = u.id) as profile_verification,
         (select count(*) from public.network_follows f where f.follower_m_uid = u.id) as follows_out,
         (select count(*) from public.network_follows f where f.followed_m_uid = u.id) as follows_in,
         (select count(*) from auth.audit_log_entries e
           where e.created_at between u.created_at - interval '10 minutes' and u.created_at + interval '10 minutes') as auth_audit_events_near_creation,
         r.fk_references
  from unlinked u
  left join refs r on r.id = u.id
)
select ref, status, created_on,
       case
         when platform_actor then 'synthetic_platform_actor'
         when creator_profile then 'unresolved_creator_without_account'
         when profile_visibility is not null then 'unresolved_orphaned_member_profile'
         else 'unresolved_no_evidence'
       end as classification,
       case
         when platform_actor then 'Intentional actor created by migration; not a person. Keep unlinked.'
         when profile_visibility = 'public' and profile_discoverable then 'Public and discoverable with no sign-in account. Owner decision needed; nothing changed.'
         else 'Evidence does not settle identity. Owner decision needed; nothing changed.'
       end as note,
       platform_actor_enabled, creator_profile, profile_visibility, profile_discoverable,
       profile_verification, follows_out, follows_in, auth_audit_events_near_creation, fk_references
from signals
order by created_on;

rollback;
