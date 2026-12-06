import { handleProductWidgetReadiness, PRODUCT_WIDGET_READINESS } from './product-widget-readiness.js';
import { handleArcade, ARCADE_PREFIX } from './arcade/index.js';
import { handleEup, EUP_PREFIX } from './eup/router.js';
import { guardWorldRelease } from './world-release.js';
import { handleFundingIntelligence, FUNDING_PREFIX } from './funding-intelligence.js';
import { allowedOrigins, applyCors, corsHeaders, fail, logEvent, reply } from './lib/http.js';
import whip from './whip/booking-gate.js';
import {handleAtNight} from './at-night.js';
import prim3 from './prim3/index.js';
import { handlePrim3Levels, PRIM3_LEVELS_PREFIX } from './prim3/levels.js';
import { handleMissionSources, MISSION_SOURCES_PREFIX } from './mission-sources.js';
import { handleNewsDesk, NEWS_DESK_PATH } from './prim3/news-desk.js';
import { handleLearning, LEARNING_PATH } from './prim3/learning.js';
import { handleHq, HQ_PATH } from './hq/stations.js';
import seekFirst from './seek-first/index.js';
import { buildEquityUpriseHaloProjection } from './seek-first/equity-uprise-halo.js';
import { handleWorldLayers } from './world-layers.js';
import { handleHaloLayers, handleWorldGeocode, WORLD_GEOCODE_PATH } from './world-halo-layers.js';
import { handleHaloOps } from './world-halo-ops.js';
import { handleWorldEnvironment, ENVIRONMENT_PATH } from './world-environment.js';
import { handleWorldMembers, MEMBERS_PATH } from './world-members.js';
import { handleWorldCctv } from './world-cctv.js';
import { handleWorldAccess } from './world-access.js';
import { handleIntelRequest } from './intel/router.js';
import { handlePublicComment } from './public-comment.js';
import { handleWorldIon, WORLD_ION_PATH } from './world-ion.js';
import { AccessError, verifyAccess } from './seek-first/access.js';
import { handleWorldNews, handleWorldNewsHeat, NEWS_PATH, NEWS_HEAT_PATH } from './world-news.js';
import { handleWorldNewsPairs, NEWS_PAIRS_PATH } from './world-news-pairs.js';
import { handleWorldWeather, WEATHER_PREFIX } from './world-weather.js';
import SEEK_FIRST_CONSOLE_HTML from './seek-first/console.html';
import { CATALOG } from './ai/envelope.js';
import { APP_EXPERIENCE_PATH, handleAppExperience } from './app-experience.js';

export { HereTenantAgent } from './here-tenant-agent.js';

function configured(env) {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

function sbHeaders(env) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json'
  };
}

async function sb(env, path) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, { headers: sbHeaders(env) });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw Object.assign(new Error('McCluster database request failed'), { status: res.status, detail: data });
  return data;
}

async function sbCount(env, path) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    headers: { ...sbHeaders(env), prefer: 'count=exact', range: '0-0' }
  });
  if (!res.ok) return null;
  const range = res.headers.get('content-range') || '';
  const total = range.split('/')[1];
  return total && total !== '*' ? Number(total) : null;
}

async function authUser(req, env) {
  const authorization = req.headers.get('authorization') || '';
  if (!authorization.toLowerCase().startsWith('bearer ')) return null;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization }
  });
  if (!res.ok) return null;
  return res.json();
}

async function equityUpriseRole(req, env) {
  const user = await authUser(req, env);
  if (!user) return { user: null, role: 'visitor' };

  // Owner/admin Halo authority follows the canonical McCluster house-owner
  // membership, never an email string or an Equity Uprise profile role.
  const orgs = await sb(env, 'orgs?slug=eq.mccluster&select=id&limit=1');
  const houseId = orgs?.[0]?.id;
  if (houseId) {
    const memberships = await sb(
      env,
      `org_members?org_id=eq.${encodeURIComponent(houseId)}&profile_id=eq.${encodeURIComponent(user.id)}&role=eq.owner&select=org_id&limit=1`
    );
    if (memberships?.length) return { user, role: 'owner' };
  }

  const rows = await sb(env, `eu_profiles?id=eq.${encodeURIComponent(user.id)}&select=role&limit=1`);
  const role = ['member', 'host', 'editor', 'client', 'admin'].includes(rows?.[0]?.role)
    ? rows[0].role
    : 'visitor';
  return { user, role };
}

async function requireHouseOwner(req, env) {
  const user = await authUser(req, env);
  if (!user) throw Object.assign(new Error('Authentication required'), { status: 401 });

  const orgs = await sb(env, 'orgs?slug=eq.mccluster&select=id&limit=1');
  const houseId = orgs?.[0]?.id;
  if (!houseId) throw Object.assign(new Error('McCluster house organization is not configured'), { status: 503 });

  const memberships = await sb(env, `org_members?org_id=eq.${encodeURIComponent(houseId)}&profile_id=eq.${encodeURIComponent(user.id)}&role=eq.owner&select=org_id,role&limit=1`);
  if (!memberships?.length) throw Object.assign(new Error('McCluster house owner access required'), { status: 403 });
  return user;
}

async function appByKey(env, key) {
  const rows = await sb(env, `platform_apps?app_key=eq.${encodeURIComponent(key)}&enabled=eq.true&select=*`);
  return rows?.[0] || null;
}

async function feePolicy(env, appId, orgId) {
  const orgFilter = orgId ? `&org_id=eq.${encodeURIComponent(orgId)}` : '&org_id=is.null';
  let rows = await sb(env, `platform_fee_policies?app_id=eq.${encodeURIComponent(appId)}${orgFilter}&enabled=eq.true&order=effective_at.desc&limit=1&select=*`);
  if (!rows?.length && orgId) {
    rows = await sb(env, `platform_fee_policies?app_id=eq.${encodeURIComponent(appId)}&org_id=is.null&enabled=eq.true&order=effective_at.desc&limit=1&select=*`);
  }
  return rows?.[0] || null;
}

function pct(cents, bps) {
  return Math.round(Number(cents || 0) * Number(bps || 0) / 10000);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      const releaseDenied = await guardWorldRelease(request, env);
      if (releaseDenied) return releaseDenied;
      if (path === '/health' && request.method === 'GET') {
        return reply(request, env, {
          ok: true,
          service: 'mccluster'
        });
      }

      if (path.startsWith('/v1/at-night/')) {
        return handleAtNight(request, env);
      }

      if (path === '/v1' && request.method === 'GET') {
        return reply(request, env, CATALOG);
      }

      /* The iPhone app's per-section experience (native or web): public read, house-owner write (./app-experience.js). */
      if (path === APP_EXPERIENCE_PATH) {
        return handleAppExperience(request, env, { requireHouseOwner });
      }

      if (path === ARCADE_PREFIX || path.startsWith(ARCADE_PREFIX + '/')) {
        return handleArcade(request, env, { requireHouseOwner });
      }

      /* Admin-only E=Up product workspace (Control → Products → E=Up). The one exception, the League member
         branch /v1/eup/member/league, verifies the session with authUser instead (./eup/router.js). */
      if (path === EUP_PREFIX || path.startsWith(EUP_PREFIX + '/')) {
        return handleEup(request, env, { requireHouseOwner, authUser });
      }

      if (path === PRIM3_LEVELS_PREFIX || path.startsWith(`${PRIM3_LEVELS_PREFIX}/`)) {
        return handlePrim3Levels(request, env, { requireHouseOwner });
      }
      if (path === MISSION_SOURCES_PREFIX || path.startsWith(MISSION_SOURCES_PREFIX + '/')) return handleMissionSources(request, env, { requireHouseOwner });

      /* PRIM3 news desk: the 24 agents' briefs and reactions, owner only (./prim3/news-desk.js) */
      if (path === NEWS_DESK_PATH) {
        return handleNewsDesk(request, env, { requireHouseOwner });
      }

      /* PRIM3 learning evidence: lab sessions, certificates, pathways, HSEEP exercises; house owner only for now (./prim3/learning.js) */
      if (path === LEARNING_PATH || path.startsWith(`${LEARNING_PATH}/`)) {
        return handleLearning(request, env, { requireHouseOwner, authUser });
      }

      /* Equity Uprise HQ stations: one station ID and app route for the 3D building and the scroll view; the target's
         own membership decides every call (./hq/stations.js, docs/design/equity-uprise-building/HQ-STATION-WIRING.md) */
      if (path === HQ_PATH || path.startsWith(`${HQ_PATH}/`)) {
        return handleHq(request, env, { requireHouseOwner, authUser });
      }

      if (path === '/v1/prim3' || path.startsWith('/v1/prim3/')) {
        return prim3.fetch(request, env);
      }

      /* the World's news from GDELT, read from our own tables (./world-news.js) */
      if (path === NEWS_PATH) {
        const news = await handleWorldNews(request, env);
        if (news) return news;
      }
      /* how many stories mention each country, or each place in one country: the World's news heat map */
      if (path === NEWS_HEAT_PATH) {
        const heat = await handleWorldNewsHeat(request, env);
        if (heat) return heat;
      }
      /* headlines paired with Halo map items by McCluster Core, house owner only (./world-news-pairs.js) */
      if (path === NEWS_PAIRS_PATH) {
        const pairs = await handleWorldNewsPairs(request, env);
        if (pairs) return pairs;
      }
      /* Connecticut weather, read from McCluster Core's once-per-region snapshot, house owner only (./world-weather.js) */
      if (path === WEATHER_PREFIX || path.startsWith(`${WEATHER_PREFIX}/`)) {
        const weather = await handleWorldWeather(request, env);
        if (weather) return weather;
      }
      /* accounts by the IP place of their latest signed-in visit: exact for the house owner, countries of five or more for
         everyone else (./world-members.js) */
      if (path === MEMBERS_PATH) {
        const members = await handleWorldMembers(request, env);
        if (members) return members;
      }

      /* Consumer public-government environmental contract; no Halo gates are changed. */
      if (path === ENVIRONMENT_PATH || path.startsWith(`${ENVIRONMENT_PATH}/`)) {
        return handleWorldEnvironment(request, env);
      }

      /* Optional World layers: release guard above, then provider adapter. */
      if (path.startsWith('/v1/world/layers/')) {
        const layer = await handleWorldLayers(request, env);
        if (layer) return layer;
        /* Halo feeds on the admin globe, owner-only by the same guard (./world-halo-layers.js) */
        const halo = await handleHaloLayers(request, env);
        if (halo) return halo;
        /* NOAA water-level stations, owner-only by the same guard and again in the handler (./world-halo-ops.js) */
        const tides = await handleHaloOps(request, env);
        if (tides) return tides;
      }

      /* Halo operations (the owner's missions and people) and one station's water level, owner-only twice (./world-halo-ops.js) */
      if (path.startsWith('/v1/world/halo/') || path.startsWith('/v1/world/tides/')) {
        const ops = await handleHaloOps(request, env);
        if (ops) return ops;
      }

      /* place search for the admin globe, owner-only by the same guard */
      if (path === WORLD_GEOCODE_PATH) {
        const geocode = await handleWorldGeocode(request, env);
        if (geocode) return geocode;
      }

      /* which World layers this viewer may open, by level (./world-access.js) */
      if (path === '/v1/world/access') {
        const access = await handleWorldAccess(request, env);
        if (access) return access;
      }

      /* mission-gated CCTV: signed in, privacy acknowledged, a completed
         mission; proxied from Halo server to server (./world-cctv.js) */
      if (path.startsWith('/v1/world/cctv/')) {
        const cctv = await handleWorldCctv(request, env);
        if (cctv) return cctv;
      }

      /* File a public comment: open federal comment periods, read only, behind
         PUBLIC_COMMENT_LISTING_ENABLED (./public-comment.js). Never files a comment. */
      if (path.startsWith('/v1/public-comment/')) {
        const comment = await handlePublicComment(request, env);
        if (comment) return comment;
      }

      /* the World's Cesium ion: terrain, aerial imagery and buildings,
         with the account's token kept here (./world-ion.js) */
      if (path === WORLD_ION_PATH || path.startsWith(`${WORLD_ION_PATH}/`)) {
        const ion = await handleWorldIon(request, env);
        if (ion) return ion;
      }

      if (path === '/v1/equity-uprise/halo-globe' && request.method === 'GET') {
        const viewer = await equityUpriseRole(request, env);
        const projection = await buildEquityUpriseHaloProjection(env, { role: viewer.role });
        return reply(request, env, { ok: true, ...projection });
      }

      /* the evidence -> claim -> briefing -> decision -> mission -> outcome
         loop (./intel/router.js, docs/control-plane/INTEL-TO-MISSION-CANON.md).
         Owner-only except the privacy-safe /v1/intel/geo aggregate. */
      if (path === '/v1/intel' || path.startsWith('/v1/intel/')) {
        const intel = await handleIntelRequest(request, env, { requireHouseOwner, authUser });
        if (intel) return intel;
      }

      if (path === '/v1/seek-first' || path.startsWith('/v1/seek-first/')) {
        return seekFirst.fetch(request, env, { requireHouseOwner });
      }

      /* THE INTERNAL SPATIAL CONSOLE.

         Not a public page and not part of the published site. It carries no
         data and no credential of its own: everything it draws comes back from
         /v1/seek-first/*, which requires a McCluster house owner. Cloudflare Access,
         when SEEK_FIRST_ACCESS_TEAM_DOMAIN and SEEK_FIRST_ACCESS_AUD are set on the Worker,
         is verified here so the shell itself stops being reachable too.

         With SEEK_FIRST_ACCESS_REQUIRED="true" in wrangler.toml, losing those two
         to a deploy makes this route 503 rather than quietly serve the shell. */
      if (path === '/internal/seek-first' && request.method === 'GET') {
        try {
          await verifyAccess(request, env);
        } catch (error) {
          if (error instanceof AccessError) {
            return fail(request, env, error.message, error.status, {
              code: error.code,
              ...(error.detail === null || error.detail === undefined ? {} : error.detail)
            });
          }
          throw error;
        }
        return new Response(SEEK_FIRST_CONSOLE_HTML, {
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'private, no-store',
            'x-robots-tag': 'noindex, nofollow, noarchive, noimageindex',
            'x-frame-options': 'DENY',
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
            'permissions-policy': 'geolocation=(), microphone=(), camera=()',
            'content-security-policy': [
              "default-src 'none'",
              "base-uri 'none'",
              "form-action 'none'",
              "frame-ancestors 'none'",
              // CesiumJS compiles WebAssembly (Draco, Basis) and evaluates
              // generated shader/glTF code at runtime. Verified in a cold
              // browser: without these the globe never constructs at all.
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' https://cdn.jsdelivr.net blob:",
              "worker-src blob: https://cdn.jsdelivr.net",
              "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
              "font-src https://cdn.jsdelivr.net data:",
              "img-src 'self' data: blob: https://tile.openstreetmap.org https://cdn.jsdelivr.net https://tile.googleapis.com https://*.googleapis.com https://*.gstatic.com https://*.cesium.com",
              // Cesium requests imagery and terrain tiles with XHR, not <img>,
              // so every tile host must appear here as well as in img-src.
              // Verified in a cold browser: omitting tile.openstreetmap.org
              // renders a blank globe with no error the user can see.
              "connect-src 'self' https://zmnhbrjyhxzhkxmhkexs.supabase.co https://cdn.jsdelivr.net https://tile.openstreetmap.org https://tile.googleapis.com https://*.googleapis.com https://*.gstatic.com https://api.cesium.com https://assets.ion.cesium.com https://*.cesium.com"
            ].join('; ')
          }
        });
      }

      if (!configured(env)) return fail(request, env, 'McCluster is not configured', 503);

      if (path === '/internal/here-tenant-agent' && request.method === 'GET') {
        await requireHouseOwner(request, env);
        const id = env.HereTenantAgent.idFromName('health');
        const stub = env.HereTenantAgent.get(id);
        return stub.fetch(request);
      }

      /* Funding Intelligence is a private Control route. Authentication and
         house-owner authorization run before even reading catalog state or
         contacting external grant providers. Never publish partner proposals. */
      if (path === FUNDING_PREFIX || path.startsWith(FUNDING_PREFIX + '/')) {
        await requireHouseOwner(request, env);
        return await handleFundingIntelligence(request, env, {
          read: p => sb(env, p)
        });
      }

      if (path === '/v1/me' && request.method === 'GET') {
        const user = await authUser(request, env);
        if (!user) return fail(request, env, 'Authentication required', 401);
        return reply(request, env, {
          user: { id: user.id, email: user.email, phone: user.phone, user_metadata: user.user_metadata || {} }
        });
      }

      /* THE CONTROL PLANE'S ONE CALL.

         Operational state belongs to the house, not merely to any authenticated
         application user. Counts come back through PostgREST's exact-count header
         rather than by fetching rows, so a busy inbox costs the same as an empty one. */
      if (path === '/v1/status' && request.method === 'GET') {
        const user = await requireHouseOwner(request, env);

        const [apps, requests, inboxIn, convos, channels] = await Promise.all([
          sbCount(env, 'platform_apps?enabled=eq.true&select=id'),
          sbCount(env, 'site_requests?select=id'),
          sbCount(env, 'inbox_messages?direction=eq.in&select=id'),
          sbCount(env, 'inbox_conversations?select=id'),
          sb(env, 'inbox_channels?select=key,enabled').catch(() => null)
        ]);

        /* The legacy ai_harness_status RPC is retired (see the AI harness
           contract test): every status check called it and got a 404. The
           context plane reports its own health through /v1/ai, so this route
           says where to look instead of asking a function that is gone. */
        const harness = { ok: null, schema: 'ai_context', health: '/v1/ai' };

        return reply(request, env, {
          ok: true,
          checked_at: new Date().toISOString(),
          operator: { id: user.id, email: user.email },
          database: {
            reachable: apps !== null
          },
          worker: {
            service: 'mccluster',
            durable_object_bound: Boolean(env.HereTenantAgent),
            allowed_origins: allowedOrigins(env).length
          },
          counts: {
            apps_enabled: apps,
            site_requests: requests,
            inbox_messages_in: inboxIn,
            conversations: convos
          },
          channels: Array.isArray(channels) ? channels : [],
          harness
        });
      }

      if (path === PRODUCT_WIDGET_READINESS) {
        return handleProductWidgetReadiness(request, env, { requireHouseOwner, read: p => sb(env, p) });
      }

      if (path === '/v1/apps' && request.method === 'GET') {
        const rows = await sb(env, 'platform_apps?enabled=eq.true&order=product_family.asc,name.asc&select=app_key,name,product_family,kind,bundle_id,public_url');
        return reply(request, env, { apps: rows || [] });
      }

      if (path === '/v1/fees/quote' && request.method === 'GET') {
        const appKey = url.searchParams.get('app_key');
        const baseCents = Math.max(0, Math.round(Number(url.searchParams.get('base_cents') || 0)));
        const whiteLabel = ['1', 'true', 'yes'].includes(String(url.searchParams.get('white_label') || '').toLowerCase());
        const orgId = url.searchParams.get('org_id') || null;
        if (!appKey || !baseCents) return fail(request, env, 'app_key and positive base_cents are required');
        const app = await appByKey(env, appKey);
        if (!app) return fail(request, env, 'Unknown McCluster application', 404);
        const policy = await feePolicy(env, app.id, orgId);
        if (!policy) return fail(request, env, 'No fee policy configured for this application', 404);
        const payerFee = pct(baseCents, policy.payer_fee_bps);
        const receiverBps = whiteLabel ? policy.white_label_payee_fee_bps : policy.payee_fee_bps;
        const receiverFee = pct(baseCents, receiverBps);
        return reply(request, env, {
          app: { key: app.app_key, name: app.name },
          policy: {
            key: policy.policy_key,
            currency: policy.currency,
            payer_fee_bps: policy.payer_fee_bps,
            payee_fee_bps: receiverBps,
            white_label: whiteLabel,
            white_label_subscription_cents: policy.white_label_subscription_cents
          },
          quote: {
            base_amount_cents: baseCents,
            payer_fee_cents: payerFee,
            payer_total_cents: baseCents + payerFee,
            payee_fee_cents: receiverFee,
            platform_revenue_before_processing_cents: payerFee + receiverFee,
            payee_economic_amount_cents: Math.max(0, baseCents - receiverFee)
          }
        });
      }

      /* THE WHIP APPS TALK HERE.

         This used to answer every call from Rider, Driver and Rentals
         with a 503 telling whoever read it to put the handlers in
         workers/mccluster/src/whip/. Three finished applications were
         shipping requests at that note. The handlers are in that folder
         now, and identity-gateway is the outermost layer of the chain:
         identity gates, then ownership checks, then driver and ride
         transitions, then the auth proxy, then rides and rentals. */
      if (path === '/api' || path.startsWith('/api/')) {
        const response = await whip.fetch(request, env);
        return applyCors(request, env, response);
      }

      return fail(request, env, 'Not found', 404);
    } catch (error) {
      logEvent('error', {
        path,
        method: request.method,
        message: error instanceof Error ? error.message : String(error),
        status: error.status || 500
      });
      return fail(request, env, error.message || 'McCluster request failed', error.status || 500, error.detail);
    }
  }
};
