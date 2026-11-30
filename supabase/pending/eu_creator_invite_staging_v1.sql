-- REVIEW ONLY. Private staging promotion only. Never apply to production.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
create table public.eu_creator_invite_links (
  token_hash text primary key check(token_hash ~ '^[0-9a-f]{64}$'),
  org_id uuid not null references public.eu_platform_tenants(org_id) on delete cascade,
  issued_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  redeemed_by uuid references auth.users(id),
  redeemed_at timestamptz,
  check ((redeemed_by is null) = (redeemed_at is null))
);
alter table public.eu_creator_invite_links enable row level security;
revoke all on public.eu_creator_invite_links from public, anon, authenticated, service_role;

-- Canonical enabled artist org only. No general workspace invitations.
create function public.eu_creator_invite_rpc(p_action text, p_hash text, p_actor uuid default null,
  p_slug text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid;
  v_name text;
  v_slug text;
  v_listing boolean;
  v_inv public.eu_creator_invite_links%rowtype;
  v_role text;
begin
  if p_action not in ('issue','inspect','accept','public','private','invited') or p_action is null
    or (p_action in ('issue','inspect','accept','invited') and (p_hash is null or p_hash !~ '^[0-9a-f]{64}$')) then
    return jsonb_build_object('state','not_found');
  end if;
  if p_action in ('inspect','accept','invited') then
    select * into v_inv from public.eu_creator_invite_links i where i.token_hash = p_hash for update;
    if not found then return jsonb_build_object('state','not_found'); end if;
  end if;
  select o.id,o.slug,t.display_name,t.public_listing into v_org,v_slug,v_name,v_listing
    from public.orgs o join public.eu_platform_tenants t on t.org_id=o.id
    join public.eu_platform_registry p on p.org_id=t.platform_org_id
    where o.enabled and t.enabled and p.enabled and p.platform_key='equity-uprise' and t.tenant_kind='artist'
      and (p_slug is null or o.slug=p_slug)
      and case when p_action in ('inspect','accept','invited') then o.id=v_inv.org_id else o.slug=p_slug end
    for share of o,t,p;
  if not found then return jsonb_build_object('state','not_found'); end if;
  if p_actor is not null then
    select m.role into v_role from public.org_members m where m.org_id=v_org and m.profile_id=p_actor for share;
  end if;
  if p_action='issue' then
    if v_role is distinct from 'owner' then return jsonb_build_object('state','forbidden'); end if;
    insert into public.eu_creator_invite_links(token_hash,org_id,issued_by,expires_at)
      values(p_hash,v_org,p_actor,clock_timestamp()+interval '24 hours') returning * into v_inv;
  elsif p_action='accept' then
    if p_actor is null then return jsonb_build_object('state','forbidden'); end if;
    if v_inv.expires_at <= clock_timestamp() then return jsonb_build_object('state','expired'); end if;
    if v_inv.redeemed_by is not null then
      if v_inv.redeemed_by <> p_actor or v_role is null then return jsonb_build_object('state','used'); end if;
      -- Same authenticated member may retry a lost response; never recreate removed membership.
    else
      if v_role is not null then return jsonb_build_object('state','already_member','slug',v_slug,'name',v_name,'role',v_role); end if;
      insert into public.org_members(org_id,profile_id,role) values(v_org,p_actor,'viewer') on conflict do nothing;
      select m.role into v_role from public.org_members m where m.org_id=v_org and m.profile_id=p_actor;
      update public.eu_creator_invite_links set redeemed_by=p_actor,redeemed_at=clock_timestamp() where token_hash=p_hash;
    end if;
  elsif p_action in ('inspect','invited') then
    if v_inv.expires_at <= clock_timestamp() then return jsonb_build_object('state','expired'); end if;
    if v_inv.redeemed_by is not null then return jsonb_build_object('state','used'); end if;
  elsif p_action='public' and not v_listing then
    return jsonb_build_object('state','not_found');
  elsif p_action='private' and v_role is null then
    return jsonb_build_object('state','forbidden');
  end if;
  return jsonb_build_object('state','valid','slug',v_slug,'name',v_name,'role',v_role,
    'expires_at',v_inv.expires_at);
end
$$;
revoke all on function public.eu_creator_invite_rpc(text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.eu_creator_invite_rpc(text,text,uuid,text) to service_role;
commit;
