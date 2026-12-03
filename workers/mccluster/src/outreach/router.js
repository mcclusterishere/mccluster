/* Owner-only Hedwig outreach routes on Worker `mccluster`.
   These endpoints never start a campaign or send mail. */
import { fail, reply } from '../lib/http.js';
import { callHedwigTool, hedwigConfigFromEnv } from './hedwig.js';

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}/;

function serviceHeaders(env, extra = {}) {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    'content-type': 'application/json',
    ...extra
  };
}

async function rest(env, path, init = {}) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: serviceHeaders(env, init.headers || {})
  });
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) {
    throw Object.assign(new Error(body?.message || body?.error || `Supabase ${response.status}`), {
      status: 502,
      detail: body
    });
  }
  return body;
}

async function houseOrgId(env) {
  if (env.MCCLUSTER_HOUSE_ORG_ID) return env.MCCLUSTER_HOUSE_ORG_ID;
  const rows = await rest(env, 'orgs?slug=eq.mccluster&select=id&limit=1');
  return rows?.[0]?.id || null;
}

async function requireOwner(env, user) {
  if (!user) throw Object.assign(new Error('Authentication required'), { status: 401 });
  const orgId = await houseOrgId(env);
  if (!orgId) throw Object.assign(new Error('McCluster house organization is not configured'), { status: 503 });
  const params = new URLSearchParams({
    org_id: `eq.${orgId}`,
    profile_id: `eq.${user.id}`,
    role: 'eq.owner',
    select: 'org_id',
    limit: '1'
  });
  const rows = await rest(env, `org_members?${params.toString()}`);
  if (!rows?.length) {
    throw Object.assign(new Error('McCluster house owner access required'), { status: 403 });
  }
  return orgId;
}

async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  try { return JSON.parse(text); }
  catch { throw Object.assign(new Error('Body must be JSON'), { status: 400 }); }
}

export async function handleOutreachRequest(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (path !== '/v1/outreach' && !path.startsWith('/v1/outreach/')) return null;

  try {
  await requireOwner(env, user);

  if (path === '/v1/outreach' && request.method === 'GET') {
    let configured = true;
    try { hedwigConfigFromEnv(env); } catch { configured = false; }
    return reply(request, env, {
      configured,
      sends: false,
      note: 'Campaigns stay in draft. Nothing here can start a campaign or send mail.',
      routes: {
        campaigns: '/v1/outreach/campaigns',
        stats: '/v1/outreach/campaigns/stats',
        enroll: '/v1/outreach/campaigns/enroll'
      }
    });
  }

  hedwigConfigFromEnv(env);

  if (path === '/v1/outreach/campaigns' && request.method === 'GET') {
    const data = await callHedwigTool('campaign_list', { limit: 50 }, env);
    return reply(request, env, data);
  }

  if (path === '/v1/outreach/campaigns' && request.method === 'POST') {
    const body = await readJson(request);
    const name = String(body.name || '').trim();
    const timezone = String(body.timezone || 'America/New_York').trim();
    if (!name || name.length > 120) {
      throw Object.assign(new Error('name is required (1-120 characters)'), { status: 400 });
    }
    if (!timezone || timezone.length > 64) {
      throw Object.assign(new Error('timezone is required'), { status: 400 });
    }
    const data = await callHedwigTool(
      'campaign_create',
      { requestId: crypto.randomUUID(), name, timezone },
      env
    );
    return reply(request, env, data, 201);
  }

  if (path === '/v1/outreach/campaigns/stats' && request.method === 'GET') {
    const campaignId = String(url.searchParams.get('campaignId') || '').trim();
    const from = String(url.searchParams.get('from') || '').trim();
    const to = String(url.searchParams.get('to') || '').trim();
    if (!ID_RE.test(campaignId) || !DATE_RE.test(from) || !DATE_RE.test(to)) {
      throw Object.assign(new Error('campaignId, from (YYYY-MM-DD) and to (YYYY-MM-DD) are required'), { status: 400 });
    }
    const data = await callHedwigTool('campaign_stats', { campaignId, from, to }, env);
    return reply(request, env, data);
  }

  if (path === '/v1/outreach/campaigns/enroll' && request.method === 'POST') {
    const body = await readJson(request);
    const campaignId = String(body.campaignId || '').trim();
    const contactIds = Array.isArray(body.contactIds) ? body.contactIds.map((id) => String(id).trim()) : [];
    if (body.confirm !== true) {
      throw Object.assign(new Error('confirm:true is required to enroll leads'), { status: 400 });
    }
    if (!ID_RE.test(campaignId) || !contactIds.length || contactIds.length > 200 || contactIds.some((id) => !ID_RE.test(id))) {
      throw Object.assign(new Error('campaignId and 1-200 contactIds are required'), { status: 400 });
    }
    const data = await callHedwigTool(
      'campaign_enroll',
      {
        requestId: crypto.randomUUID(),
        campaignId,
        contactIds,
        allowPreviousOutreach: body.allowPreviousOutreach === true
      },
      env
    );
    return reply(request, env, data);
  }

  if (path === '/v1/outreach/campaigns/start' || path.endsWith('/start') || path.endsWith('/test') || path.endsWith('/reply')) {
    return fail(request, env, 'Starting a campaign, test sends and replies are blocked on this API. Start from Hedwig after review.', 403);
  }

  return fail(request, env, 'Not found', 404);
  } catch (error) {
    return fail(request, env, error.message || 'Outreach request failed', error.status || 500, error.detail);
  }

}
