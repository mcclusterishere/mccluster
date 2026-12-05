-- Open Live broadcast eligibility to every signed-in platform M-Account member.
--
-- Preserves:
--   - Unauthenticated callers or users missing an M identity fail closed (`can_host: false`).
--   - House owners (`public.eu_is_admin()`) keep `basis: 'owner'` and `max_stage_seats: 8`.
--   - Explicit cohort / client_project / staff grant holders preserve their grant categories/seats (`basis: 'grant'`).
--   - Every other signed-in M-Account member receives `can_host: true`, `basis: 'member'`,
--     all 5 live categories (`music`, `build`, `learn`, `field`, `forum`), `max_stage_seats: 1`, `support_allowed: false`.
--   - SECURITY DEFINER + locked search_path; execute restricted to `authenticated`.

create or replace function public.live_host_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_muid uuid := public.current_m_uid();
  v_categories text[];
  v_seats smallint;
  v_support boolean;
begin
  if v_user is null or v_muid is null then
    return jsonb_build_object(
      'can_host', false,
      'basis', 'none',
      'allowed_categories', '[]'::jsonb,
      'max_stage_seats', 0,
      'support_allowed', false
    );
  end if;

  if (select public.eu_is_admin()) then
    return jsonb_build_object(
      'can_host', true,
      'basis', 'owner',
      'allowed_categories', to_jsonb(array['music', 'build', 'learn', 'field', 'forum']::text[]),
      'max_stage_seats', 8,
      'support_allowed', false
    );
  end if;

  select array_agg(distinct cat order by cat),
         max(g.max_stage_seats)::smallint,
         coalesce(bool_or(g.support_allowed), false)
    into v_categories, v_seats, v_support
    from public.network_live_host_grants g
    cross join lateral unnest(g.allowed_categories) cat
   where g.m_uid = v_muid
     and g.status = 'active'
     and g.starts_at <= now()
     and (g.expires_at is null or g.expires_at > now())
     and (
       g.basis <> 'cohort'
       or exists (
         select 1
           from public.action_cohort_members cm
           join public.action_cohorts c on c.id = cm.cohort_id
          where cm.m_uid = v_muid
            and cm.cohort_id = g.cohort_id
            and c.status = 'active'
       )
     )
     and (
       g.basis <> 'client_project'
       or exists (
         select 1
           from public.m_auth_user_links l
           join public.org_members om on om.profile_id = l.auth_user_id
          where l.m_uid = v_muid
            and om.org_id = g.org_id
       )
     );

  if coalesce(cardinality(v_categories), 0) > 0 then
    return jsonb_build_object(
      'can_host', true,
      'basis', 'grant',
      'allowed_categories', to_jsonb(v_categories),
      'max_stage_seats', coalesce(v_seats, 4),
      'support_allowed', coalesce(v_support, false)
    );
  end if;

  return jsonb_build_object(
    'can_host', true,
    'basis', 'member',
    'allowed_categories', to_jsonb(array['music', 'build', 'learn', 'field', 'forum']::text[]),
    'max_stage_seats', 1,
    'support_allowed', false
  );
end;
$$;

revoke all on function public.live_host_context() from public, anon;
grant execute on function public.live_host_context() to authenticated;
