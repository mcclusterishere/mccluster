-- McCluster OS Modular App Registry, Marketplace Pricing & Per-User Entitlements v1
--
-- Pending: review and apply to Supabase (zmnhbrjyhxzhkxmhkexs), then move to
-- supabase/migrations/ and update supabase/production-ledger.json + live-callers.json.
--
-- Security model:
--   - Catalog (`public.os_modules`): read-only for clients (`anon`/`authenticated` see enabled
--     non-internal modules). All mutations go exclusively through `service_role` in Worker `mccluster`
--     after `requireHouseOwner`.
--   - Entitlements (`public.os_user_modules`): `authenticated` may read only their own rows
--     (`user_id = (select auth.uid())`). Clients have ZERO insert/update/delete grants.
--     Admin overrides (`source = 'admin_override'`) allow turning ANY module ON or OFF per user
--     at will. Paid purchases use Stripe (`stripe_subscription` / `stripe_one_time`) supporting
--     mixed per-module pricing (`free`, `subscription`, `one_time`, `both`, `none`).
--   - Audit/Webhook Idempotency (`public.os_module_events`): `service_role` only.

create table if not exists public.os_modules (
  module_key text primary key check (module_key ~ '^[a-z][a-z0-9_-]{0,47}$'),
  title text not null,
  tagline text not null default '',
  description text not null default '',
  category text not null check (category in ('core','commerce','music','creator','crm','analytics','uprise','system','apps')),
  icon_key text not null default 'grid',
  route_hash text not null,
  external_page text,
  sort_order integer not null default 100,
  pinned_default boolean not null default false,
  access_mode text not null default 'admin_only' check (access_mode in ('public','free','paid','invite_only','admin_only')),
  pricing_model text not null default 'none' check (pricing_model in ('none','free','subscription','one_time','both')),
  monthly_price_cents integer check (monthly_price_cents is null or monthly_price_cents >= 0),
  one_time_price_cents integer check (one_time_price_cents is null or one_time_price_cents >= 0),
  currency text not null default 'usd',
  stripe_monthly_price_id text,
  stripe_one_time_price_id text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.os_user_modules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  module_key text not null references public.os_modules(module_key) on delete cascade,
  enabled boolean not null default true,
  source text not null check (source in ('admin_override','stripe_subscription','stripe_one_time','free_unlock')),
  billing_mode text not null default 'free' check (billing_mode in ('free','subscription','one_time','override')),
  status text not null default 'active' check (status in ('active','revoked','past_due','canceled','expired')),
  stripe_customer_id text,
  stripe_subscription_id text,
  stripe_checkout_session_id text,
  stripe_price_id text,
  current_period_end timestamptz,
  granted_by uuid references auth.users(id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, module_key)
);

create table if not exists public.os_module_events (
  event_id text primary key,
  event_type text not null,
  user_id uuid references auth.users(id) on delete set null,
  module_key text references public.os_modules(module_key) on delete set null,
  actor_id uuid references auth.users(id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_os_modules_category_sort
  on public.os_modules (category, sort_order, module_key);

create index if not exists idx_os_user_modules_user_status
  on public.os_user_modules (user_id, status, enabled);

create index if not exists idx_os_user_modules_module_key
  on public.os_user_modules (module_key);

create index if not exists idx_os_user_modules_granted_by
  on public.os_user_modules (granted_by);

create index if not exists idx_os_user_modules_sub_id
  on public.os_user_modules (stripe_subscription_id)
  where stripe_subscription_id is not null;

create index if not exists idx_os_module_events_user
  on public.os_module_events (user_id, created_at desc);

create index if not exists idx_os_module_events_module
  on public.os_module_events (module_key);

create index if not exists idx_os_module_events_actor
  on public.os_module_events (actor_id);

alter table public.os_modules enable row level security;
alter table public.os_modules force row level security;
alter table public.os_user_modules enable row level security;
alter table public.os_user_modules force row level security;
alter table public.os_module_events enable row level security;
alter table public.os_module_events force row level security;

revoke all on table public.os_modules from public, anon, authenticated;
revoke all on table public.os_user_modules from public, anon, authenticated;
revoke all on table public.os_module_events from public, anon, authenticated;

grant select on table public.os_modules to anon, authenticated;
grant select on table public.os_user_modules to authenticated;

drop policy if exists os_modules_public_select on public.os_modules;
create policy os_modules_public_select
  on public.os_modules
  for select
  to anon, authenticated
  using (enabled = true and access_mode <> 'admin_only');

drop policy if exists os_user_modules_self_select on public.os_user_modules;
create policy os_user_modules_self_select
  on public.os_user_modules
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.os_user_has_module(
  p_user_id uuid,
  p_module_key text,
  p_is_admin boolean default false
)
returns boolean
language sql
stable
security invoker
set search_path = 'public'
as $function$
  select exists (
    select 1
    from public.os_modules m
    left join public.os_user_modules u
      on u.module_key = m.module_key
     and u.user_id = p_user_id
    where m.module_key = p_module_key
      and m.enabled = true
      and (
        p_is_admin = true
        or (
          u.source = 'admin_override'
          and u.enabled = true
          and u.status = 'active'
          and (u.current_period_end is null or u.current_period_end > now())
        )
        or (
          coalesce(u.source = 'admin_override' and u.enabled = false, false) = false
          and (
            m.access_mode = 'public'
            or (p_user_id is not null and m.access_mode = 'free')
            or (
              p_user_id is not null
              and m.access_mode = 'paid'
              and u.enabled = true
              and u.status = 'active'
              and (
                u.source = 'stripe_one_time'
                or (
                  u.source in ('stripe_subscription', 'free_unlock')
                  and (u.current_period_end is null or u.current_period_end > now())
                )
              )
            )
          )
        )
      )
  );
$function$;

create or replace function public.os_resolve_user_modules(
  p_user_id uuid default null,
  p_is_admin boolean default false
)
returns table (
  module_key text,
  title text,
  tagline text,
  description text,
  category text,
  icon_key text,
  route_hash text,
  external_page text,
  sort_order integer,
  pinned_default boolean,
  access_mode text,
  pricing_model text,
  monthly_price_cents integer,
  one_time_price_cents integer,
  currency text,
  unlocked boolean,
  entitlement_source text,
  billing_mode text,
  status text,
  current_period_end timestamptz
)
language sql
stable
security invoker
set search_path = 'public'
as $function$
  select
    m.module_key,
    m.title,
    m.tagline,
    m.description,
    m.category,
    m.icon_key,
    m.route_hash,
    m.external_page,
    m.sort_order,
    m.pinned_default,
    m.access_mode,
    m.pricing_model,
    m.monthly_price_cents,
    m.one_time_price_cents,
    m.currency,
    case
      when p_is_admin then true
      when u.source = 'admin_override' then
        (u.enabled and u.status = 'active' and (u.current_period_end is null or u.current_period_end > now()))
      when m.access_mode = 'public' then true
      when p_user_id is not null and m.access_mode = 'free' then true
      when p_user_id is not null and m.access_mode = 'paid' and u.enabled = true and u.status = 'active' then
        case
          when u.source = 'stripe_one_time' then true
          when u.source in ('stripe_subscription', 'free_unlock') then (u.current_period_end is null or u.current_period_end > now())
          else false
        end
      else false
    end as unlocked,
    case
      when p_is_admin then 'house_owner'
      else u.source
    end as entitlement_source,
    u.billing_mode,
    u.status,
    u.current_period_end
  from public.os_modules m
  left join public.os_user_modules u
    on u.module_key = m.module_key
   and u.user_id = p_user_id
  where m.enabled = true
    and (p_is_admin = true or m.access_mode <> 'admin_only' or (u.source = 'admin_override' and u.enabled = true and u.status = 'active'))
  order by m.sort_order asc, m.module_key asc;
$function$;

revoke all on function public.os_user_has_module(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.os_resolve_user_modules(uuid, boolean) from public, anon, authenticated;
grant execute on function public.os_user_has_module(uuid, text, boolean) to service_role;
grant execute on function public.os_resolve_user_modules(uuid, boolean) to service_role;

insert into public.os_modules (
  module_key, title, tagline, description, category, icon_key, route_hash, external_page,
  sort_order, pinned_default, access_mode, pricing_model, monthly_price_cents, one_time_price_cents
) values
  ('home',           'Home',          'Command overview',        'Your live summary, workspace card, KPIs, Quick Actions, and recent activity.', 'core',      'home',     '#home:today',               null,             10, true,  'free',       'free',         null, null),
  ('play',           'Play',          'Music player',            'Continuous audio player across the platform.',                                  'music',     'play',     '#sell:music:catalog',       'listen.html',    20, true,  'public',     'none',         null, null),
  ('inbox',          'Inbox',         'Messages & threads',      'Customer DMs, social threads, and direct replies in one quiet list.',          'crm',       'chat',     '#people:inbox:conversations', null,           30, true,  'paid',       'both',         900,  4900),
  ('here',           'HERE',          'Profile & front door',    'Canonical HERE front door and artist showcase.',                               'core',      'mark',     '#home:today',               'index.html',     40, true,  'public',     'none',         null, null),
  ('analytics',      'Analytics',     'Black globe telemetry',   'Traffic, audience journeys, music attention, cameras, and forensics.',         'analytics', 'chart',    '#insights:overview',        null,             50, true,  'paid',       'subscription', 2900, null),
  ('world',          'Globe',         'Equity Uprise World',     'Live global movement feed and mission map.',                                   'uprise',    'globe',    '#system:uprise:missions',   'mnet.html?view=feed', 60, true, 'public', 'none',         null, null),
  ('games',          'Games',         'Game Hub & Arcade',       'Course mini-games, City Arcade, and interactive worlds.',                      'apps',      'games',    '#create:level-forge',       'game-hub.html',  70, true,  'public',     'none',         null, null),
  ('marketplace',    'Marketplace',   'Mini-Apps & Storefront',  'Unlock modular McCluster OS mini-apps or shop merch and seller drops.',        'commerce',  'store',    '#sell:store:marketplace',   null,             80, true,  'public',     'free',         null, null),
  ('ai',             'McCluster AI',  'Resident AI & voice',     'Chat, voice turns, image vision, and worker routing across your hardware.',    'core',      'spark',    '#home:ask',                 null,             90, false, 'paid',       'both',         1900, 12900),
  ('orders',         'Orders',        'Sales & fulfillment',     'Track sales sparklines and fulfill print, merch, record, and custom orders.',  'commerce',  'bag',      '#sell:orders:all',          null,             100, false, 'paid',      'subscription', 1900, null),
  ('bookings',       'Bookings',      'Appointments & calls',    'Schedule and manage studio or service bookings.',                              'commerce',  'cal',      '#sell:orders:booking-records', null,          110, false, 'paid',      'both',         1200, 7900),
  ('payments',       'Payments',      'Invoices & payouts',      'Track client service billing and verified receipts.',                          'commerce',  'card',     '#sell:payments:payments',   null,             120, false, 'paid',      'subscription', 1900, null),
  ('renewals',       'Renewals',      'Recurring retainers',     'Track hosting, subscriptions, and recurring client agreements.',               'commerce',  'repeat',   '#sell:payments:renewals',   null,             130, false, 'paid',      'subscription', 1500, null),
  ('shop',           'Shop Ops',      'Prints & merch admin',    'Inventory, back office operations, print rights, and wall drops.',             'commerce',  'shirt',    '#sell:store:operations',    null,             140, false, 'paid',      'both',         2400, 14900),
  ('direct-sales',   'Direct Sales',  'Direct music checkout',   'Sell music downloads and bundles directly without third-party splits.',        'music',     'note',     '#sell:store:direct',        null,             150, false, 'paid',      'both',         1900, 9900),
  ('music-catalog',  'Music Catalog', 'Releases & distribution', 'Manage tracks, ISRCs, vaults, release lanes, and catalog reviews.',            'music',     'disc',     '#sell:music:catalog',       null,             160, false, 'paid',      'both',         1900, 11900),
  ('lyrics-stems',   'Lyrics & Stems','Audio stem isolation',    'Separate vocals, drums, bass, and instrumentation plus timed lyric editing.',  'music',     'waves',    '#sell:music:lyrics',        null,             170, false, 'paid',      'both',         1500, 8900),
  ('artists',        'Artists',       'Label & acting-as desk',  'Manage roster profiles and switch active artist context safely.',             'music',     'users',    '#sell:music:artists',       null,             180, false, 'paid',      'subscription', 1900, null),
  ('song-test',      'Song Test',     'Listener feedback',       'Review track verdicts and full-listen feedback reasons.',                      'music',     'check',    '#create:song-test',         null,             190, false, 'paid',      'one_time',     null, 3900),
  ('media-studio',   'Media Studio',  'AI images & video',       'Generate images, video frames, and campaign creatives with GPU workers.',      'creator',   'frame',    '#create:projects:projects', null,             200, false, 'paid',      'subscription', 2900, null),
  ('library',        'Library',       'Media assets & vault',    'Browse, reuse, and organize rendered assets across projects.',                 'creator',   'folder',   '#create:projects:library',  null,             210, false, 'free',      'free',         null, null),
  ('social-publish', 'Publish',       'Social composer & queue', 'Draft posts, schedule drops, and manage linked social accounts.',              'creator',   'send',     '#create:publish:channels',  null,             220, false, 'paid',      'subscription', 2400, null),
  ('instagram',      'Instagram',     'IG Reels & insights',     'Manage Instagram connections, reels publishing, and post metrics.',            'creator',   'camera',   '#create:publish:instagram', null,             230, false, 'paid',      'subscription', 1900, null),
  ('site-builder',   'Front Page',    'Homepage visual editor',  'Edit your public landing sections and live layout safely.',                    'creator',   'layout',   '#create:front-page',        null,             240, false, 'paid',      'both',         1500, 9900),
  ('clipping',       'Clipping',      'Paid clip campaigns',     'Launch clip bounties and approve creator clip submissions.',                   'creator',   'scissors', '#create:clipping',          null,             250, false, 'paid',      'subscription', 1900, null),
  ('crm',            'Contacts',      'People & companies',      'Unified directory of contacts, organizations, and customer notes.',            'crm',       'people',   '#people:contacts',          null,             260, false, 'paid',      'subscription', 1900, null),
  ('deals',          'Pipeline',      'Leads & next actions',    'Track active deals through stages and assign follow-up steps.',                'crm',       'kanban',   '#people:deals:pipeline',    null,             270, false, 'paid',      'subscription', 1900, null),
  ('clients',        'Clients',       'Projects & deliverables', 'Client portals, site requests, scope deliverables, and approvals.',            'crm',       'briefcase','#people:clients:clients',   null,             280, false, 'paid',      'subscription', 2900, null),
  ('outreach',       'Outreach',      'Email campaigns',         'Automated cold outreach queues, templates, and reply handling.',               'crm',       'mail',     '#people:outreach',          null,             290, false, 'paid',      'subscription', 2400, null),
  ('ai-reply',       'Desk Bot',      'Automated replies & KB',  'Configure bot knowledge base, channel boundaries, and safety approvals.',      'crm',       'bot',      '#people:inbox:ai-reply',    null,             300, false, 'paid',      'subscription', 2900, null),
  ('eup',            'E=Up',          'Civic & league ops',      'Environmental Justice League, civic governance, companies, and sources.',      'uprise',    'shield',   '#system:eup',               null,             310, false, 'admin_only','none',         null, null),
  ('missions',       'Missions',      'Fellows & field ops',     'Review mission pitches, identity verifications, and field memos.',             'uprise',    'flag',     '#system:uprise:missions',   null,             320, false, 'admin_only','none',         null, null),
  ('funding',        'Funding',       'Grants & intelligence',   'Track grant opportunities, bounties, and submission readiness.',               'uprise',    'award',    '#system:uprise:funding',    null,             330, false, 'admin_only','none',         null, null),
  ('code-build',     'Code Build',    'Autonomous code PRs',     'Queue scoped Core code_patch jobs and inspect draft pull requests.',           'system',    'code',     '#system:build',             null,             340, false, 'admin_only','none',         null, null),
  ('system-health',  'System & Core', 'Infra, jobs & hardware',  'Monitor API Worker, Supabase, OVH Core, paired GPUs, and runtime costs.',      'system',    'system',   '#system:overview',          null,             350, false, 'admin_only','none',         null, null),
  ('module-controls','Switchboard',   'Admin OS controls',       'Turn mini-app modules on or off per user and set Marketplace pricing.',        'system',    'sliders',  '#system:modules',           null,             360, false, 'admin_only','none',         null, null)
on conflict (module_key) do update set
  title = excluded.title,
  tagline = excluded.tagline,
  description = excluded.description,
  category = excluded.category,
  icon_key = excluded.icon_key,
  route_hash = excluded.route_hash,
  external_page = excluded.external_page,
  sort_order = excluded.sort_order,
  pinned_default = excluded.pinned_default,
  access_mode = excluded.access_mode,
  pricing_model = excluded.pricing_model,
  monthly_price_cents = excluded.monthly_price_cents,
  one_time_price_cents = excluded.one_time_price_cents,
  updated_at = now();
