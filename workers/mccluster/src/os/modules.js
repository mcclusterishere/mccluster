// McCluster OS modular app registry, admin kill-switch overrides, and Stripe Marketplace billing.
// Canonical backend lives here in Worker `mccluster` over Supabase (`zmnhbrjyhxzhkxmhkexs`).

import { reply, fail } from '../lib/http.js';
import { returnOrigin } from '../platform/hosts.generated.js';
import { stripeRequest, verifyStripeWebhook } from '../whip/stripe.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[a-z][a-z0-9_-]{0,47}$/;
const ACCESS_MODES = new Set(['public', 'free', 'paid', 'invite_only', 'admin_only']);
const PRICING_MODELS = new Set(['none', 'free', 'subscription', 'one_time', 'both']);
const BILLABLE_STATUSES = new Set(['active', 'trialing', 'past_due', 'canceled', 'incomplete', 'incomplete_expired', 'paused']);
const WEBHOOK_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed'
]);

export const DEFAULT_OS_MODULES = Object.freeze([
  { module_key: 'home', title: 'Home', tagline: 'Command overview', description: 'Your live summary, workspace card, KPIs, Quick Actions, and recent activity.', category: 'core', icon_key: 'home', route_hash: '#home:today', external_page: null, sort_order: 10, pinned_default: true, access_mode: 'free', pricing_model: 'free', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'play', title: 'Play', tagline: 'Music player', description: 'Continuous audio player across the platform.', category: 'music', icon_key: 'play', route_hash: '#sell:music:catalog', external_page: 'listen.html', sort_order: 20, pinned_default: true, access_mode: 'public', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'inbox', title: 'Inbox', tagline: 'Messages & threads', description: 'Customer DMs, social threads, and direct replies in one quiet list.', category: 'crm', icon_key: 'chat', route_hash: '#people:inbox:conversations', external_page: null, sort_order: 30, pinned_default: true, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 900, one_time_price_cents: 4900, currency: 'usd', enabled: true },
  { module_key: 'here', title: 'HERE', tagline: 'Profile & front door', description: 'Canonical HERE front door and artist showcase.', category: 'core', icon_key: 'mark', route_hash: '#home:today', external_page: 'index.html', sort_order: 40, pinned_default: true, access_mode: 'public', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'analytics', title: 'Analytics', tagline: 'Black globe telemetry', description: 'Traffic, audience journeys, music attention, cameras, and forensics.', category: 'analytics', icon_key: 'chart', route_hash: '#insights:overview', external_page: null, sort_order: 50, pinned_default: true, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 2900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'world', title: 'Globe', tagline: 'Equity Uprise World', description: 'Live global movement feed and mission map.', category: 'uprise', icon_key: 'globe', route_hash: '#system:uprise:missions', external_page: 'mnet.html?view=feed', sort_order: 60, pinned_default: true, access_mode: 'public', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'games', title: 'Games', tagline: 'Game Hub & Arcade', description: 'Course mini-games, City Arcade, and interactive worlds.', category: 'apps', icon_key: 'games', route_hash: '#create:level-forge', external_page: 'game-hub.html', sort_order: 70, pinned_default: true, access_mode: 'public', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'marketplace', title: 'Marketplace', tagline: 'Mini-Apps & Storefront', description: 'Unlock modular McCluster OS mini-apps or shop merch and seller drops.', category: 'commerce', icon_key: 'store', route_hash: '#sell:store:marketplace', external_page: null, sort_order: 80, pinned_default: true, access_mode: 'public', pricing_model: 'free', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'ai', title: 'McCluster AI', tagline: 'Resident AI & voice', description: 'Chat, voice turns, image vision, and worker routing across your hardware.', category: 'core', icon_key: 'spark', route_hash: '#home:ask', external_page: null, sort_order: 90, pinned_default: false, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 1900, one_time_price_cents: 12900, currency: 'usd', enabled: true },
  { module_key: 'orders', title: 'Orders', tagline: 'Sales & fulfillment', description: 'Track sales sparklines and fulfill print, merch, record, and custom orders.', category: 'commerce', icon_key: 'bag', route_hash: '#sell:orders:all', external_page: null, sort_order: 100, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'bookings', title: 'Bookings', tagline: 'Appointments & calls', description: 'Schedule and manage studio or service bookings.', category: 'commerce', icon_key: 'cal', route_hash: '#sell:orders:booking-records', external_page: null, sort_order: 110, pinned_default: false, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 1200, one_time_price_cents: 7900, currency: 'usd', enabled: true },
  { module_key: 'payments', title: 'Payments', tagline: 'Invoices & payouts', description: 'Track client service billing and verified receipts.', category: 'commerce', icon_key: 'card', route_hash: '#sell:payments:payments', external_page: null, sort_order: 120, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'renewals', title: 'Renewals', tagline: 'Recurring retainers', description: 'Track hosting, subscriptions, and recurring client agreements.', category: 'commerce', icon_key: 'repeat', route_hash: '#sell:payments:renewals', external_page: null, sort_order: 130, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1500, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'shop', title: 'Shop Ops', tagline: 'Prints & merch admin', description: 'Inventory, back office operations, print rights, and wall drops.', category: 'commerce', icon_key: 'shirt', route_hash: '#sell:store:operations', external_page: null, sort_order: 140, pinned_default: false, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 2400, one_time_price_cents: 14900, currency: 'usd', enabled: true },
  { module_key: 'direct-sales', title: 'Direct Sales', tagline: 'Direct music checkout', description: 'Sell music downloads and bundles directly without third-party splits.', category: 'music', icon_key: 'note', route_hash: '#sell:store:direct', external_page: null, sort_order: 150, pinned_default: false, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 1900, one_time_price_cents: 9900, currency: 'usd', enabled: true },
  { module_key: 'music-catalog', title: 'Music Catalog', tagline: 'Releases & distribution', description: 'Manage tracks, ISRCs, vaults, release lanes, and catalog reviews.', category: 'music', icon_key: 'disc', route_hash: '#sell:music:catalog', external_page: null, sort_order: 160, pinned_default: false, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 1900, one_time_price_cents: 11900, currency: 'usd', enabled: true },
  { module_key: 'lyrics-stems', title: 'Lyrics & Stems', tagline: 'Audio stem isolation', description: 'Separate vocals, drums, bass, and instrumentation plus timed lyric editing.', category: 'music', icon_key: 'waves', route_hash: '#sell:music:lyrics', external_page: null, sort_order: 170, pinned_default: false, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 1500, one_time_price_cents: 8900, currency: 'usd', enabled: true },
  { module_key: 'artists', title: 'Artists', tagline: 'Label & acting-as desk', description: 'Manage roster profiles and switch active artist context safely.', category: 'music', icon_key: 'users', route_hash: '#sell:music:artists', external_page: null, sort_order: 180, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'song-test', title: 'Song Test', tagline: 'Listener feedback', description: 'Review track verdicts and full-listen feedback reasons.', category: 'music', icon_key: 'check', route_hash: '#create:song-test', external_page: null, sort_order: 190, pinned_default: false, access_mode: 'paid', pricing_model: 'one_time', monthly_price_cents: null, one_time_price_cents: 3900, currency: 'usd', enabled: true },
  { module_key: 'media-studio', title: 'Media Studio', tagline: 'AI images & video', description: 'Generate images, video frames, and campaign creatives with GPU workers.', category: 'creator', icon_key: 'frame', route_hash: '#create:projects:projects', external_page: null, sort_order: 200, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 2900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'library', title: 'Library', tagline: 'Media assets & vault', description: 'Browse, reuse, and organize rendered assets across projects.', category: 'creator', icon_key: 'folder', route_hash: '#create:projects:library', external_page: null, sort_order: 210, pinned_default: false, access_mode: 'free', pricing_model: 'free', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'social-publish', title: 'Publish', tagline: 'Social composer & queue', description: 'Draft posts, schedule drops, and manage linked social accounts.', category: 'creator', icon_key: 'send', route_hash: '#create:publish:channels', external_page: null, sort_order: 220, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 2400, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'instagram', title: 'Instagram', tagline: 'IG Reels & insights', description: 'Manage Instagram connections, reels publishing, and post metrics.', category: 'creator', icon_key: 'camera', route_hash: '#create:publish:instagram', external_page: null, sort_order: 230, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'site-builder', title: 'Front Page', tagline: 'Homepage visual editor', description: 'Edit your public landing sections and live layout safely.', category: 'creator', icon_key: 'layout', route_hash: '#create:front-page', external_page: null, sort_order: 240, pinned_default: false, access_mode: 'paid', pricing_model: 'both', monthly_price_cents: 1500, one_time_price_cents: 9900, currency: 'usd', enabled: true },
  { module_key: 'clipping', title: 'Clipping', tagline: 'Paid clip campaigns', description: 'Launch clip bounties and approve creator clip submissions.', category: 'creator', icon_key: 'scissors', route_hash: '#create:clipping', external_page: null, sort_order: 250, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'crm', title: 'Contacts', tagline: 'People & companies', description: 'Unified directory of contacts, organizations, and customer notes.', category: 'crm', icon_key: 'people', route_hash: '#people:contacts', external_page: null, sort_order: 260, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'deals', title: 'Pipeline', tagline: 'Leads & next actions', description: 'Track active deals through stages and assign follow-up steps.', category: 'crm', icon_key: 'kanban', route_hash: '#people:deals:pipeline', external_page: null, sort_order: 270, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 1900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'clients', title: 'Clients', tagline: 'Projects & deliverables', description: 'Client portals, site requests, scope deliverables, and approvals.', category: 'crm', icon_key: 'briefcase', route_hash: '#people:clients:clients', external_page: null, sort_order: 280, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 2900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'outreach', title: 'Outreach', tagline: 'Email campaigns', description: 'Automated cold outreach queues, templates, and reply handling.', category: 'crm', icon_key: 'mail', route_hash: '#people:outreach', external_page: null, sort_order: 290, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 2400, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'ai-reply', title: 'Desk Bot', tagline: 'Automated replies & KB', description: 'Configure bot knowledge base, channel boundaries, and safety approvals.', category: 'crm', icon_key: 'bot', route_hash: '#people:inbox:ai-reply', external_page: null, sort_order: 300, pinned_default: false, access_mode: 'paid', pricing_model: 'subscription', monthly_price_cents: 2900, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'eup', title: 'E=Up', tagline: 'Civic & league ops', description: 'Environmental Justice League, civic governance, companies, and sources.', category: 'uprise', icon_key: 'shield', route_hash: '#system:eup', external_page: null, sort_order: 310, pinned_default: false, access_mode: 'admin_only', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'missions', title: 'Missions', tagline: 'Fellows & field ops', description: 'Review mission pitches, identity verifications, and field memos.', category: 'uprise', icon_key: 'flag', route_hash: '#system:uprise:missions', external_page: null, sort_order: 320, pinned_default: false, access_mode: 'admin_only', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'funding', title: 'Funding', tagline: 'Grants & intelligence', description: 'Track grant opportunities, bounties, and submission readiness.', category: 'uprise', icon_key: 'award', route_hash: '#system:uprise:funding', external_page: null, sort_order: 330, pinned_default: false, access_mode: 'admin_only', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'code-build', title: 'Code Build', tagline: 'Autonomous code PRs', description: 'Queue scoped Core code_patch jobs and inspect draft pull requests.', category: 'system', icon_key: 'code', route_hash: '#system:build', external_page: null, sort_order: 340, pinned_default: false, access_mode: 'admin_only', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'system-health', title: 'System & Core', tagline: 'Infra, jobs & hardware', description: 'Monitor API Worker, Supabase, OVH Core, paired GPUs, and runtime costs.', category: 'system', icon_key: 'system', route_hash: '#system:overview', external_page: null, sort_order: 350, pinned_default: false, access_mode: 'admin_only', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true },
  { module_key: 'module-controls', title: 'Switchboard', tagline: 'Admin OS controls', description: 'Turn mini-app modules on or off per user and set Marketplace pricing.', category: 'system', icon_key: 'sliders', route_hash: '#system:modules', external_page: null, sort_order: 360, pinned_default: false, access_mode: 'admin_only', pricing_model: 'none', monthly_price_cents: null, one_time_price_cents: null, currency: 'usd', enabled: true }
]);

const httpError = (status, message, code) => Object.assign(new Error(message), { status, code });

function sbHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json',
    ...extra
  };
}

function isPendingSqlError(status, detail) {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail || {});
  const code = typeof detail === 'object' && detail ? String(detail.code || '') : '';
  return code === '42P01' || code === '42883' || code === 'PGRST202' || code === 'PGRST205' ||
    /does not exist|Could not find the (function|table)|schema cache/i.test(text);
}

async function sbRequest(env, path, options = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw httpError(503, 'Supabase service configuration unavailable', 'SUPABASE_UNAVAILABLE');
  }
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers: sbHeaders(env, options.headers || {}),
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    if (isPendingSqlError(res.status, data)) {
      throw httpError(503, 'OS modules migration is pending application in Supabase.', 'OS_MODULES_SQL_PENDING');
    }
    throw httpError(res.status >= 500 ? 503 : res.status, 'Database request failed', 'OS_DB_ERROR');
  }
  return data;
}

async function authUser(request, env) {
  const bearer = request.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(bearer)) return null;
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: bearer }
  });
  if (!res.ok) return null;
  const user = await res.json().catch(() => null);
  return user?.id && UUID_RE.test(user.id) ? user : null;
}

async function isHouseOwner(env, user) {
  if (!user?.id || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const orgs = await sbRequest(env, 'orgs?slug=eq.mccluster&select=id&limit=1');
    const houseId = orgs?.[0]?.id;
    if (!houseId) return false;
    const rows = await sbRequest(
      env,
      `org_members?org_id=eq.${encodeURIComponent(houseId)}&profile_id=eq.${encodeURIComponent(user.id)}&role=eq.owner&select=org_id&limit=1`
    );
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return false;
  }
}

async function requireHouseOwner(request, env) {
  const user = await authUser(request, env);
  if (!user) throw httpError(401, 'Sign in required', 'AUTH_REQUIRED');
  if (!await isHouseOwner(env, user)) throw httpError(403, 'House owner access required', 'OWNER_REQUIRED');
  return user;
}

async function readBoundedJson(request, maxBytes = 16384) {
  if (!request.headers.get('content-type')?.includes('application/json')) {
    throw httpError(415, 'Content-Type application/json required', 'UNSUPPORTED_MEDIA');
  }
  const reader = request.body?.getReader();
  if (!reader) throw httpError(400, 'Request body required', 'BODY_REQUIRED');
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel();
      throw httpError(413, 'Request payload too large', 'PAYLOAD_TOO_LARGE');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const parsed = JSON.parse(text + decoder.decode());
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Object required');
    return parsed;
  } catch {
    throw httpError(400, 'Invalid JSON object', 'INVALID_JSON');
  }
}

function fallbackModules(user, admin) {
  return DEFAULT_OS_MODULES
    .filter(m => admin || m.access_mode !== 'admin_only')
    .map(m => ({
      ...m,
      unlocked: admin || m.access_mode === 'public' || (Boolean(user) && m.access_mode === 'free'),
      entitlement_source: admin ? 'house_owner' : null,
      billing_mode: null,
      status: null,
      current_period_end: null
    }));
}

function sanitizeModuleForClient(row, isAdmin) {
  const base = {
    module_key: row.module_key,
    title: row.title,
    tagline: row.tagline || '',
    description: row.description || '',
    category: row.category,
    icon_key: row.icon_key,
    route_hash: row.route_hash,
    external_page: row.external_page || null,
    sort_order: Number(row.sort_order || 100),
    pinned_default: Boolean(row.pinned_default),
    access_mode: row.access_mode,
    pricing_model: row.pricing_model,
    monthly_price_cents: row.monthly_price_cents == null ? null : Number(row.monthly_price_cents),
    one_time_price_cents: row.one_time_price_cents == null ? null : Number(row.one_time_price_cents),
    currency: row.currency || 'usd',
    unlocked: Boolean(row.unlocked),
    entitlement_source: row.entitlement_source || null,
    billing_mode: row.billing_mode || null,
    status: row.status || null,
    current_period_end: row.current_period_end || null
  };
  if (isAdmin) {
    base.enabled = row.enabled !== false;
    base.stripe_monthly_price_id = row.stripe_monthly_price_id || null;
    base.stripe_one_time_price_id = row.stripe_one_time_price_id || null;
  }
  return base;
}

function resolveStripePrice(env, moduleRow, billingMode) {
  const suffix = billingMode === 'subscription' ? 'MONTHLY' : 'ONE_TIME';
  const envKey = `OS_MODULE_${String(moduleRow.module_key).replace(/-/g, '_').toUpperCase()}_${suffix}_PRICE_ID`;
  const rowField = billingMode === 'subscription' ? moduleRow.stripe_monthly_price_id : moduleRow.stripe_one_time_price_id;
  const priceId = (rowField && /^price_[A-Za-z0-9]+$/.test(rowField) ? rowField : null) ||
    (env[envKey] && /^price_[A-Za-z0-9]+$/.test(env[envKey]) ? env[envKey] : null);
  return priceId;
}

function respondJson(request, env, data, status = 200) {
  const res = reply(request, env, data, status);
  res.headers.set('cache-control', 'private, no-store');
  return res;
}

/* ONE ROW PER (user, module), TWO KINDS OF ACCESS. os_user_modules is unique on (user_id, module_key), so an admin
   override lives in the row a Stripe purchase also uses. The purchase is never lost to it: every event written
   while the row is an override carries {has_prior: true, prior}, the purchase as it stood (or null when there was
   none), and clearing the override restores the latest one instead of deleting the row. A Stripe event that
   arrives during an override updates that stored purchase, not the override. */
const PRIOR_FIELDS = ['enabled', 'source', 'billing_mode', 'status', 'current_period_end'];
const HAS_PRIOR = encodeURIComponent(JSON.stringify({ has_prior: true }));

function entitlementWhere(userId, moduleKey) {
  return `user_id=eq.${encodeURIComponent(userId)}&module_key=eq.${encodeURIComponent(moduleKey)}`;
}

async function readEntitlement(env, userId, moduleKey) {
  const rows = await sbRequest(env, `os_user_modules?${entitlementWhere(userId, moduleKey)}&select=${PRIOR_FIELDS.join(',')}&limit=1`);
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

function priorOf(row) {
  if (!row || row.source === 'admin_override') return null;
  return Object.fromEntries(PRIOR_FIELDS.map(k => [k, row[k] === undefined ? null : row[k]]));
}

/* the purchase an override is holding: the row itself when it is not an override, else the latest stored prior */
async function heldPurchase(env, userId, moduleKey, row) {
  if (!row) return null;
  if (row.source !== 'admin_override') return priorOf(row);
  const events = await sbRequest(env, `os_module_events?${entitlementWhere(userId, moduleKey)}&detail=cs.${HAS_PRIOR}&select=detail&order=created_at.desc&limit=1`);
  const prior = Array.isArray(events) && events[0]?.detail ? events[0].detail.prior : null;
  return prior && typeof prior === 'object' && prior.source && prior.source !== 'admin_override' ? priorOf(prior) : null;
}

/* The server half of the module gate: a handler that belongs to a module calls this before it does anything.
   The house owner passes; everyone else needs os_user_has_module, the same function the catalog resolves with. */
export async function requireModuleAccessFor(env, user, moduleKey) {
  if (!KEY_RE.test(moduleKey || '')) throw httpError(400, 'Invalid module key', 'INVALID_MODULE_KEY');
  if (!user?.id) throw httpError(401, 'Sign in required', 'AUTH_REQUIRED');
  const admin = await isHouseOwner(env, user);
  if (admin) return { user, is_admin: true };
  const allowed = await sbRequest(env, 'rpc/os_user_has_module', {
    method: 'POST',
    body: { p_user_id: user.id, p_module_key: moduleKey, p_is_admin: false }
  });
  if (allowed !== true) {
    throw Object.assign(httpError(403, `Module "${moduleKey}" is locked for this account`, 'MODULE_LOCKED'), { detail: { code: 'MODULE_LOCKED', module_key: moduleKey } });
  }
  return { user, is_admin: false };
}

export async function requireModuleAccess(request, env, moduleKey) {
  if (!KEY_RE.test(moduleKey || '')) throw httpError(400, 'Invalid module key', 'INVALID_MODULE_KEY');
  const user = await authUser(request, env);
  if (!user) throw httpError(401, 'Sign in required', 'AUTH_REQUIRED');
  return requireModuleAccessFor(env, user, moduleKey);
}

export async function handleOsModules(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path !== '/v1/os/modules' && path !== '/v1/os/checkout' && !path.startsWith('/v1/os/admin/')) {
    return null;
  }

  try {
    if (path === '/v1/os/modules') {
      if (request.method !== 'GET') return respondJson(request, env, { ok: false, error: 'Method not allowed' }, 405);
      const user = await authUser(request, env);
      const admin = await isHouseOwner(env, user);
      let pendingSql = false;
      let resolved;
      try {
        const rows = await sbRequest(env, 'rpc/os_resolve_user_modules', {
          method: 'POST',
          body: { p_user_id: user ? user.id : null, p_is_admin: admin }
        });
        resolved = Array.isArray(rows) ? rows : fallbackModules(user, admin);
        if (admin && env.SUPABASE_URL) {
          const rawCatalog = await sbRequest(env, 'os_modules?order=sort_order.asc,module_key.asc&select=*');
          const byKey = new Map(resolved.map(r => [r.module_key, r]));
          resolved = rawCatalog.map(c => ({ ...c, ...(byKey.get(c.module_key) || { unlocked: true, entitlement_source: 'house_owner' }) }));
        }
      } catch (err) {
        if (err.code === 'OS_MODULES_SQL_PENDING' || err.code === 'SUPABASE_UNAVAILABLE') {
          pendingSql = true;
          resolved = fallbackModules(user, admin);
        } else {
          throw err;
        }
      }
      const modules = resolved.map(row => sanitizeModuleForClient(row, admin));
      return respondJson(request, env, {
        ok: true,
        contract: 'mccluster-os-modules/v1',
        signed_in: Boolean(user),
        is_admin: admin,
        pending_sql: pendingSql,
        modules
      });
    }

    if (path === '/v1/os/checkout') {
      if (request.method !== 'POST') return respondJson(request, env, { ok: false, error: 'Method not allowed' }, 405);
      const user = await authUser(request, env);
      if (!user) throw httpError(401, 'Sign in required to purchase a module', 'AUTH_REQUIRED');
      const body = await readBoundedJson(request, 4096);
      if (Object.keys(body).some(k => !['module_key', 'billing_mode'].includes(k))) {
        throw httpError(400, 'Unsupported checkout fields', 'INVALID_FIELDS');
      }
      const moduleKey = typeof body.module_key === 'string' ? body.module_key.trim() : '';
      const billingMode = typeof body.billing_mode === 'string' ? body.billing_mode.trim() : '';
      if (!KEY_RE.test(moduleKey) || !['subscription', 'one_time'].includes(billingMode)) {
        throw httpError(400, 'Valid module_key and billing_mode (subscription or one_time) required', 'INVALID_INPUT');
      }
      if (!env.STRIPE_SECRET_KEY) {
        throw httpError(503, 'Stripe checkout is not configured yet', 'STRIPE_UNCONFIGURED');
      }
      if (env.CREATOR_BILLING_ALLOW_LIVE !== 'true' && !env.STRIPE_SECRET_KEY.startsWith('sk_test_')) {
        throw httpError(503, 'Module checkout is restricted to Stripe test mode', 'STRIPE_TEST_ONLY');
      }
      const rows = await sbRequest(env, `os_modules?module_key=eq.${encodeURIComponent(moduleKey)}&select=*&limit=1`);
      const mod = rows?.[0];
      if (!mod || !mod.enabled || mod.access_mode !== 'paid') {
        throw httpError(404, 'Module is not available for purchase', 'MODULE_NOT_FOR_SALE');
      }
      if (mod.pricing_model !== 'both' && mod.pricing_model !== billingMode) {
        throw httpError(400, `Module "${mod.title}" does not offer ${billingMode} pricing`, 'PRICING_MODE_UNSUPPORTED');
      }
      const priceId = resolveStripePrice(env, mod, billingMode);
      if (!priceId) {
        throw httpError(503, 'Stripe price ID is not configured for this module yet', 'PRICE_UNCONFIGURED');
      }
      const origin = returnOrigin(request.headers.get('origin'));
      const sessionParams = {
        mode: billingMode === 'subscription' ? 'subscription' : 'payment',
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${origin}/control.html?os_checkout=returned&module=${encodeURIComponent(moduleKey)}&session_id={CHECKOUT_SESSION_ID}#sell:store:marketplace`,
        cancel_url: `${origin}/control.html?os_checkout=cancelled&module=${encodeURIComponent(moduleKey)}#sell:store:marketplace`,
        client_reference_id: user.id,
        customer_email: user.email || undefined,
        metadata: { mccluster_user_id: user.id, os_module_key: moduleKey, os_billing_mode: billingMode }
      };
      if (billingMode === 'subscription') {
        sessionParams.subscription_data = { metadata: { mccluster_user_id: user.id, os_module_key: moduleKey, os_billing_mode: billingMode } };
      } else {
        sessionParams.payment_intent_data = { metadata: { mccluster_user_id: user.id, os_module_key: moduleKey, os_billing_mode: billingMode } };
      }
      const session = await stripeRequest(env, 'checkout/sessions', sessionParams, {});
      if (!session?.url || !session?.id) {
        throw httpError(502, 'Stripe checkout did not return a session', 'STRIPE_BAD_RESPONSE');
      }
      return respondJson(request, env, { ok: true, url: session.url, session_id: session.id, module_key: moduleKey, billing_mode: billingMode });
    }

    if (path === '/v1/os/admin/users') {
      if (request.method !== 'GET') return respondJson(request, env, { ok: false, error: 'Method not allowed' }, 405);
      const owner = await requireHouseOwner(request, env);
      const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
      const [profiles, entitlements, catalog] = await Promise.all([
        sbRequest(env, 'eu_profiles?select=id,handle,display_name,role,created_at&order=created_at.desc&limit=100').catch(err => {
          if (err.code === 'OS_MODULES_SQL_PENDING') throw err;
          return [];
        }),
        sbRequest(env, 'os_user_modules?select=user_id,module_key,enabled,source,billing_mode,status,current_period_end,note,updated_at&limit=1000'),
        sbRequest(env, 'os_modules?order=sort_order.asc,module_key.asc&select=*')
      ]);
      const entByUser = new Map();
      for (const row of entitlements || []) {
        if (!entByUser.has(row.user_id)) entByUser.set(row.user_id, []);
        entByUser.get(row.user_id).push(row);
      }
      const users = (Array.isArray(profiles) ? profiles : [])
        .filter(p => !q || String(p.handle || '').toLowerCase().includes(q) || String(p.display_name || '').toLowerCase().includes(q) || String(p.id || '').toLowerCase().includes(q))
        .slice(0, 60)
        .map(p => ({
          id: p.id,
          handle: p.handle || '',
          display_name: p.display_name || p.handle || p.id.slice(0, 8),
          role: p.role || 'member',
          is_self_owner: p.id === owner.id,
          overrides: entByUser.get(p.id) || []
        }));
      return respondJson(request, env, {
        ok: true,
        users,
        modules: (Array.isArray(catalog) ? catalog : []).map(m => sanitizeModuleForClient(m, true))
      });
    }

    if (path === '/v1/os/admin/toggle') {
      if (request.method !== 'POST') return respondJson(request, env, { ok: false, error: 'Method not allowed' }, 405);
      const owner = await requireHouseOwner(request, env);
      const body = await readBoundedJson(request, 4096);
      if (Object.keys(body).some(k => !['user_id', 'module_key', 'enabled', 'note', 'clear_override'].includes(k))) {
        throw httpError(400, 'Unsupported toggle fields', 'INVALID_FIELDS');
      }
      const userId = typeof body.user_id === 'string' ? body.user_id.trim() : '';
      const moduleKey = typeof body.module_key === 'string' ? body.module_key.trim() : '';
      if (!UUID_RE.test(userId) || !KEY_RE.test(moduleKey)) {
        throw httpError(400, 'Valid user_id and module_key required', 'INVALID_INPUT');
      }
      const modRows = await sbRequest(env, `os_modules?module_key=eq.${encodeURIComponent(moduleKey)}&select=module_key&limit=1`);
      if (!modRows?.length) throw httpError(404, 'Module not found', 'MODULE_NOT_FOUND');

      const current = await readEntitlement(env, userId, moduleKey);
      if (body.clear_override === true) {
        /* only an override is cleared; a purchase without one is left alone */
        if (!current || current.source !== 'admin_override') {
          return respondJson(request, env, { ok: true, cleared: false, user_id: userId, module_key: moduleKey });
        }
        const restored = await heldPurchase(env, userId, moduleKey, current);
        if (restored) {
          await sbRequest(env, `os_user_modules?${entitlementWhere(userId, moduleKey)}`, {
            method: 'PATCH',
            headers: { prefer: 'return=minimal' },
            body: { ...restored, granted_by: null, note: '', updated_at: new Date().toISOString() }
          });
        } else {
          await sbRequest(env, `os_user_modules?${entitlementWhere(userId, moduleKey)}`, { method: 'DELETE' });
        }
        await sbRequest(env, 'os_module_events', {
          method: 'POST',
          headers: { prefer: 'return=minimal' },
          body: { event_id: `admin_clear_${crypto.randomUUID()}`, event_type: 'admin.override_cleared', user_id: userId, module_key: moduleKey, actor_id: owner.id, detail: { restored } }
        });
        return respondJson(request, env, { ok: true, cleared: true, restored: Boolean(restored), user_id: userId, module_key: moduleKey });
      }

      if (typeof body.enabled !== 'boolean') {
        throw httpError(400, 'Boolean enabled flag required', 'INVALID_INPUT');
      }
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
      const prior = await heldPurchase(env, userId, moduleKey, current);
      const upserted = await sbRequest(env, 'os_user_modules?on_conflict=user_id,module_key', {
        method: 'POST',
        headers: { prefer: 'resolution=merge-duplicates,return=representation' },
        body: {
          user_id: userId,
          module_key: moduleKey,
          enabled: body.enabled,
          source: 'admin_override',
          billing_mode: 'override',
          status: body.enabled ? 'active' : 'revoked',
          /* a purchase's period end is the purchase's; the override has none of its own */
          current_period_end: null,
          granted_by: owner.id,
          note,
          updated_at: new Date().toISOString()
        }
      });
      await sbRequest(env, 'os_module_events', {
        method: 'POST',
        headers: { prefer: 'return=minimal' },
        body: {
          event_id: `admin_toggle_${crypto.randomUUID()}`,
          event_type: body.enabled ? 'admin.module_enabled' : 'admin.module_disabled',
          user_id: userId,
          module_key: moduleKey,
          actor_id: owner.id,
          detail: { enabled: body.enabled, note, has_prior: true, prior }
        }
      });
      return respondJson(request, env, { ok: true, row: Array.isArray(upserted) ? upserted[0] : upserted });
    }

    if (path === '/v1/os/admin/module') {
      if (request.method !== 'POST') return respondJson(request, env, { ok: false, error: 'Method not allowed' }, 405);
      const owner = await requireHouseOwner(request, env);
      const body = await readBoundedJson(request, 8192);
      const allowedFields = new Set(['module_key', 'title', 'tagline', 'description', 'access_mode', 'pricing_model', 'monthly_price_cents', 'one_time_price_cents', 'stripe_monthly_price_id', 'stripe_one_time_price_id', 'enabled', 'sort_order', 'pinned_default']);
      if (Object.keys(body).some(k => !allowedFields.has(k))) {
        throw httpError(400, 'Unsupported module settings field', 'INVALID_FIELDS');
      }
      const moduleKey = typeof body.module_key === 'string' ? body.module_key.trim() : '';
      if (!KEY_RE.test(moduleKey)) throw httpError(400, 'Valid module_key required', 'INVALID_INPUT');
      const patch = { updated_at: new Date().toISOString() };
      if (body.title !== undefined) patch.title = String(body.title).trim().slice(0, 64);
      if (body.tagline !== undefined) patch.tagline = String(body.tagline).trim().slice(0, 100);
      if (body.description !== undefined) patch.description = String(body.description).trim().slice(0, 320);
      if (body.access_mode !== undefined) {
        if (!ACCESS_MODES.has(body.access_mode)) throw httpError(400, 'Invalid access_mode', 'INVALID_INPUT');
        patch.access_mode = body.access_mode;
      }
      if (body.pricing_model !== undefined) {
        if (!PRICING_MODELS.has(body.pricing_model)) throw httpError(400, 'Invalid pricing_model', 'INVALID_INPUT');
        patch.pricing_model = body.pricing_model;
      }
      for (const moneyField of ['monthly_price_cents', 'one_time_price_cents']) {
        if (body[moneyField] !== undefined) {
          if (body[moneyField] !== null && (!Number.isInteger(body[moneyField]) || body[moneyField] < 0)) {
            throw httpError(400, `Invalid ${moneyField}`, 'INVALID_INPUT');
          }
          patch[moneyField] = body[moneyField];
        }
      }
      for (const priceField of ['stripe_monthly_price_id', 'stripe_one_time_price_id']) {
        if (body[priceField] !== undefined) {
          if (body[priceField] !== null && body[priceField] !== '' && !/^price_[A-Za-z0-9]+$/.test(String(body[priceField]))) {
            throw httpError(400, `Invalid ${priceField}`, 'INVALID_INPUT');
          }
          patch[priceField] = body[priceField] || null;
        }
      }
      if (body.enabled !== undefined) {
        if (typeof body.enabled !== 'boolean') throw httpError(400, 'enabled must be boolean', 'INVALID_INPUT');
        patch.enabled = body.enabled;
      }
      if (body.pinned_default !== undefined) {
        if (typeof body.pinned_default !== 'boolean') throw httpError(400, 'pinned_default must be boolean', 'INVALID_INPUT');
        patch.pinned_default = body.pinned_default;
      }
      if (body.sort_order !== undefined) {
        if (!Number.isInteger(body.sort_order) || body.sort_order < 0) throw httpError(400, 'sort_order must be non-negative integer', 'INVALID_INPUT');
        patch.sort_order = body.sort_order;
      }

      const updated = await sbRequest(env, `os_modules?module_key=eq.${encodeURIComponent(moduleKey)}`, {
        method: 'PATCH',
        headers: { prefer: 'return=representation' },
        body: patch
      });
      if (!updated?.length) throw httpError(404, 'Module not found', 'MODULE_NOT_FOUND');
      await sbRequest(env, 'os_module_events', {
        method: 'POST',
        headers: { prefer: 'return=minimal' },
        body: { event_id: `admin_mod_${crypto.randomUUID()}`, event_type: 'admin.module_updated', user_id: null, module_key: moduleKey, actor_id: owner.id, detail: patch }
      });
      return respondJson(request, env, { ok: true, module: sanitizeModuleForClient(updated[0], true) });
    }

    return null;
  } catch (err) {
    const status = [400, 401, 403, 404, 405, 413, 415, 502, 503].includes(err.status) ? err.status : 500;
    return respondJson(request, env, { ok: false, error: err.message || 'OS module request failed', code: err.code || 'OS_ERROR' }, status);
  }
}

export async function handleOsWebhook(request, env) {
  const path = new URL(request.url).pathname.replace(/\/+$/, '') || '/';
  if (path !== '/v1/os/webhook') return null;
  if (request.method !== 'POST') return fail(request, env, 'Method not allowed', 405);
  const webhookSecret = env.OS_STRIPE_WEBHOOK_SECRET || env.CREATOR_STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret || !env.STRIPE_SECRET_KEY || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return fail(request, env, 'OS Stripe webhook is not configured', 503);
  }
  let event;
  try {
    event = await verifyStripeWebhook(await request.text(), request.headers.get('stripe-signature'), webhookSecret);
  } catch {
    return fail(request, env, 'Invalid Stripe webhook signature', 400);
  }
  if (!event?.id || !event?.type || !Number.isInteger(event.created)) {
    return fail(request, env, 'Malformed Stripe event', 400);
  }
  if (event.livemode !== false && env.CREATOR_BILLING_ALLOW_LIVE !== 'true') {
    return fail(request, env, 'Live Stripe module billing is disabled', 503);
  }
  if (!WEBHOOK_EVENTS.has(event.type)) return reply(request, env, { received: true, ignored: true });

  const existing = await sbRequest(env, `os_module_events?event_id=eq.${encodeURIComponent(event.id)}&select=event_id&limit=1`);
  if (existing?.length) return reply(request, env, { received: true, deduplicated: true });

  const obj = event.data?.object || {};
  let userId = null;
  let moduleKey = null;
  let billingMode = null;
  let rowPatch = null;

  if (event.type.startsWith('checkout.session.') && obj.mode === 'payment') {
    const session = await stripeRequest(env, `checkout/sessions/${encodeURIComponent(obj.id)}`, {}, { method: 'GET' });
    userId = session.metadata?.mccluster_user_id;
    moduleKey = session.metadata?.os_module_key;
    billingMode = 'one_time';
    if (session.payment_status === 'paid' && UUID_RE.test(userId || '') && KEY_RE.test(moduleKey || '')) {
      rowPatch = {
        user_id: userId,
        module_key: moduleKey,
        enabled: true,
        source: 'stripe_one_time',
        billing_mode: 'one_time',
        status: 'active',
        stripe_customer_id: typeof session.customer === 'string' ? session.customer : session.customer?.id || null,
        stripe_checkout_session_id: session.id,
        stripe_price_id: session.metadata?.price_id || null,
        current_period_end: null,
        updated_at: new Date().toISOString()
      };
    }
  } else {
    let subId = null;
    if (event.type.startsWith('customer.subscription.')) subId = obj.id;
    else if (event.type.startsWith('invoice.')) subId = obj.subscription || obj.parent?.subscription_details?.subscription;
    else if (event.type.startsWith('checkout.session.')) subId = obj.subscription;
    if (typeof subId === 'object' && subId?.id) subId = subId.id;
    if (!subId || !/^sub_[A-Za-z0-9]+$/.test(subId)) return reply(request, env, { received: true, ignored: true });

    const sub = await stripeRequest(env, `subscriptions/${encodeURIComponent(subId)}`, {}, { method: 'GET' });
    userId = sub.metadata?.mccluster_user_id;
    moduleKey = sub.metadata?.os_module_key;
    billingMode = 'subscription';
    if (!UUID_RE.test(userId || '') || !KEY_RE.test(moduleKey || '') || !BILLABLE_STATUSES.has(sub.status)) {
      return reply(request, env, { received: true, ignored: true });
    }
    const priceId = sub.items?.data?.[0]?.price?.id || null;
    const periodEnd = sub.items?.data?.[0]?.current_period_end || sub.current_period_end;
    const active = sub.status === 'active' || sub.status === 'trialing';
    rowPatch = {
      user_id: userId,
      module_key: moduleKey,
      enabled: active,
      source: 'stripe_subscription',
      billing_mode: 'subscription',
      status: active ? 'active' : sub.status === 'past_due' ? 'past_due' : 'canceled',
      stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id || null,
      stripe_subscription_id: sub.id,
      stripe_price_id: priceId,
      current_period_end: Number.isInteger(periodEnd) ? new Date(periodEnd * 1000).toISOString() : null,
      updated_at: new Date().toISOString()
    };
  }

  if (!rowPatch) return reply(request, env, { received: true, ignored: true });

  const held = await readEntitlement(env, userId, moduleKey);
  if (held?.source === 'admin_override') {
    /* the override stays; the purchase it holds is updated (the Stripe ids too, without touching its access) */
    const ids = Object.fromEntries(Object.entries(rowPatch).filter(([k, v]) => k.startsWith('stripe_') && v != null));
    if (Object.keys(ids).length) {
      await sbRequest(env, `os_user_modules?${entitlementWhere(userId, moduleKey)}`, {
        method: 'PATCH',
        headers: { prefer: 'return=minimal' },
        body: ids
      });
    }
    await sbRequest(env, 'os_module_events', {
      method: 'POST',
      headers: { prefer: 'return=minimal' },
      body: { event_id: event.id, event_type: event.type, user_id: userId, module_key: moduleKey, detail: { billing_mode: billingMode, status: rowPatch.status, held_by_override: true, has_prior: true, prior: priorOf(rowPatch) } }
    });
    return reply(request, env, { received: true, held_by_override: true });
  }

  await sbRequest(env, 'os_user_modules?on_conflict=user_id,module_key', {
    method: 'POST',
    headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
    body: rowPatch
  });
  await sbRequest(env, 'os_module_events', {
    method: 'POST',
    headers: { prefer: 'return=minimal' },
    body: { event_id: event.id, event_type: event.type, user_id: userId, module_key: moduleKey, detail: { billing_mode: billingMode, status: rowPatch.status } }
  });
  return reply(request, env, { received: true });
}
