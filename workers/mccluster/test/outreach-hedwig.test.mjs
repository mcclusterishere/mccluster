/* Hedwig outreach adapter: draft-only tools, house-owner routes, no sends. */
import test from 'node:test';
import assert from 'node:assert/strict';

import { callHedwigTool, hedwigConfigFromEnv, parseRpcBody } from '../src/outreach/hedwig.js';
import { handleOutreachRequest } from '../src/outreach/router.js';

const ORG_ID = '123e4567-e89b-42d3-a456-426614174000';
const OWNER = { id: '423e4567-e89b-42d3-a456-426614174333', email: 'owner@example.com' };
const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role',
  MCCLUSTER_HOUSE_ORG_ID: ORG_ID,
  HEDWIG_BASE_URL: 'http://127.0.0.1:3000/',
  HEDWIG_ACCESS_TOKEN: 't'
};

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
}

function request(path, { method = 'GET', user = OWNER, body, env: requestEnv = env } = {}) {
  const headers = { origin: 'https://mccluster.org' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return handleOutreachRequest(
    new Request(`https://api.mccluster.org${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    }),
    requestEnv,
    user
  );
}

function supabase({ owner = true } = {}) {
  const calls = [];
  return {
    calls,
    handler: async (url, options = {}) => {
      const href = String(url);
      calls.push({ href, method: options.method || 'GET', body: options.body, headers: options.headers });
      if (href.includes('/rest/v1/org_members')) return jsonResponse(owner ? [{ org_id: ORG_ID }] : []);
      if (href.includes('/rest/v1/orgs')) return jsonResponse([{ id: ORG_ID, slug: 'mccluster' }]);
      if (href.includes('/mcp')) {
        return jsonResponse({
          jsonrpc: '2.0',
          id: 1,
          result: { structuredContent: { ok: true, echoed: JSON.parse(options.body || '{}') } }
        });
      }
      return jsonResponse([]);
    }
  };
}

function withFetchMock(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return Promise.resolve().then(fn).finally(() => { globalThis.fetch = original; });
}

test('requires env config and strips a trailing slash', () => {
  assert.throws(() => hedwigConfigFromEnv({}), /HEDWIG_BASE_URL/);
  assert.equal(
    hedwigConfigFromEnv({ HEDWIG_BASE_URL: 'http://127.0.0.1:3000/', HEDWIG_ACCESS_TOKEN: 'a' }).baseUrl,
    'http://127.0.0.1:3000'
  );
});

test('calls /mcp with a bearer token and returns structured content', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse({ jsonrpc: '2.0', id: 1, result: { structuredContent: { id: 'c1' } } });
  };
  const out = await callHedwigTool('campaign_create', { name: 'n' }, env, fetchImpl);
  assert.deepEqual(out, { id: 'c1' });
  assert.equal(calls[0].url, 'http://127.0.0.1:3000/mcp');
  assert.equal(calls[0].init.headers.authorization, 'Bearer t');
});

test('refuses tools that could send mail', async () => {
  const boom = async () => { throw new Error('must not call Hedwig'); };
  await assert.rejects(() => callHedwigTool('campaign_start', {}, env, boom), /not allowed/);
  await assert.rejects(() => callHedwigTool('campaign_test', {}, env, boom), /not allowed/);
  await assert.rejects(() => callHedwigTool('inbox_reply', {}, env, boom), /not allowed/);
});

test('parses SSE bodies', () => {
  assert.deepEqual(
    parseRpcBody('event: message\ndata: {"result":{"a":1}}\n\n', 'text/event-stream'),
    { result: { a: 1 } }
  );
});

test('status is owner-gated and never claims it can send', async () => {
  await withFetchMock(supabase().handler, async () => {
    const denied = await request('/v1/outreach', { user: null });
    assert.equal(denied.status, 401);
  });
  await withFetchMock(supabase({ owner: false }).handler, async () => {
    const forbidden = await request('/v1/outreach', { user: { id: 'other' } });
    assert.equal(forbidden.status, 403);
  });
  await withFetchMock(supabase().handler, async () => {
    const res = await request('/v1/outreach', { env: { ...env, HEDWIG_ACCESS_TOKEN: '' } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.configured, false);
    assert.equal(body.sends, false);
  });
});

test('creates a draft campaign and never starts one', async () => {
  const mock = supabase();
  await withFetchMock(mock.handler, async () => {
    const res = await request('/v1/outreach/campaigns', { method: 'POST', body: { name: 'Review outreach' } });
    assert.equal(res.status, 201);
    const mcp = mock.calls.find((c) => c.href.includes('/mcp'));
    const payload = JSON.parse(mcp.body);
    assert.equal(payload.params.name, 'campaign_create');
    assert.equal(payload.params.arguments.name, 'Review outreach');
    assert.equal(payload.params.arguments.timezone, 'America/New_York');

    const start = await request('/v1/outreach/campaigns/start', { method: 'POST', body: { campaignId: 'abcdefgh' } });
    assert.equal(start.status, 403);
    const started = mock.calls.filter((c) => c.href.includes('/mcp') && JSON.parse(c.body).params.name === 'campaign_start');
    assert.equal(started.length, 0);
  });
});

test('enroll requires confirm:true and list/stats reach Hedwig', async () => {
  const mock = supabase();
  await withFetchMock(mock.handler, async () => {
    const refused = await request('/v1/outreach/campaigns/enroll', {
      method: 'POST',
      body: { campaignId: 'abcdefgh', contactIds: ['ijklmnop'] }
    });
    assert.equal(refused.status, 400);

    const enrolled = await request('/v1/outreach/campaigns/enroll', {
      method: 'POST',
      body: { campaignId: 'abcdefgh', contactIds: ['ijklmnop'], confirm: true }
    });
    assert.equal(enrolled.status, 200);

    const listed = await request('/v1/outreach/campaigns');
    assert.equal(listed.status, 200);

    const stats = await request('/v1/outreach/campaigns/stats?campaignId=abcdefgh&from=2026-12-01&to=2026-12-03');
    assert.equal(stats.status, 200);

    const tools = mock.calls.filter((c) => c.href.includes('/mcp')).map((c) => JSON.parse(c.body).params.name);
    assert.deepEqual(tools, ['campaign_enroll', 'campaign_list', 'campaign_stats']);
  });
});

test('returns 503 when Hedwig is not configured for work routes', async () => {
  const empty = { ...env, HEDWIG_BASE_URL: '', HEDWIG_ACCESS_TOKEN: '' };
  await withFetchMock(supabase().handler, async () => {
    const res = await request('/v1/outreach/campaigns', { env: empty });
    assert.equal(res.status, 503);
  });
});
