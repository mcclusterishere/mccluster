import test from 'node:test';
import assert from 'node:assert/strict';
import { handleAiRequest } from '../src/ai/router.js';

const HOUSE = '123e4567-e89b-42d3-a456-426614174000';
const FOREIGN = '223e4567-e89b-42d3-a456-426614174000';
const OWNER = { id: '323e4567-e89b-42d3-a456-426614174000' };
const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-service' };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

async function simulate(request, { houseOwner = true, pending = [], user = OWNER, statusMissing = false } = {}) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (href.includes('/rest/v1/orgs?')) return json([{ id: HOUSE }]);
    if (href.includes('/rest/v1/org_members?')) return json(houseOwner ? [{ org_id: HOUSE, role: 'owner' }] : []);
    if (href.includes('/rest/v1/ops_agent_jobs?') && (init.method || 'GET') === 'GET') return json(pending);
    if (href.endsWith('/rest/v1/ops_agent_jobs') && init.method === 'POST') return json([{ id: 'new-job', ...JSON.parse(init.body) }], 201);
    if (href.endsWith('/rpc/ops_ontology_refresh_status_service')) return statusMissing ? json({ message: 'not found' }, 404) : json({ state: { last_status: 'applied', last_runtime_ms: 9, last_lag_seconds: 0.4 }, recent_runs: [] });
    throw new Error('Unexpected privileged request: ' + href);
  };
  try { return { response: await handleAiRequest(request, env, user), calls }; }
  finally { globalThis.fetch = originalFetch; }
}

const post = (body = {}) => new Request('https://api.mccluster.org/v1/ai/ontology-refresh', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

test('signed-out callers and non-owners cannot read or trigger the ontology refresh', async () => {
  const anon = await simulate(post(), { user: null });
  assert.equal(anon.response.status, 401);
  assert.equal(anon.calls.length, 0);
  const member = await simulate(post(), { houseOwner: false });
  assert.equal(member.response.status, 403);
  assert.ok(!member.calls.some(c => c.href.includes('ops_agent_jobs')));
  const read = await simulate(new Request('https://api.mccluster.org/v1/ai/ontology-refresh'), { houseOwner: false });
  assert.equal(read.response.status, 403);
});

test('a foreign org selector is refused before any job is touched', async () => {
  const { response, calls } = await simulate(post({ org_id: FOREIGN }));
  assert.equal(response.status, 403);
  assert.ok(!calls.some(c => c.href.endsWith('/rest/v1/ops_agent_jobs') && c.method === 'POST'));
});

test('the owner enqueues one manual refresh for the house org', async () => {
  const { response, calls } = await simulate(post({ force: true }));
  assert.equal(response.status, 202);
  const data = await response.json();
  assert.equal(data.queued, true);
  const insert = calls.find(c => c.href.endsWith('/rest/v1/ops_agent_jobs') && c.method === 'POST');
  assert.equal(insert.body.job_type, 'ontology_refresh');
  assert.equal(insert.body.org_id, HOUSE);
  assert.equal(insert.body.input.trigger, 'manual');
  assert.equal(insert.body.input.force, true);
  assert.equal(insert.body.input.requested_by_user, OWNER.id);
});

test('a manual trigger while a refresh is queued or running coalesces instead of adding a job', async () => {
  const { response, calls } = await simulate(post(), { pending: [{ id: 'hourly-job', status: 'running' }] });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.coalesced, true);
  assert.equal(data.job.id, 'hourly-job');
  assert.ok(!calls.some(c => c.href.endsWith('/rest/v1/ops_agent_jobs') && c.method === 'POST'));
});

test('the owner reads runtime and lag, and an unprovisioned migration reads as not provisioned', async () => {
  const live = await simulate(new Request('https://api.mccluster.org/v1/ai/ontology-refresh'));
  assert.equal(live.response.status, 200);
  const body = await live.response.json();
  assert.equal(body.provisioned, true);
  assert.equal(body.state.last_runtime_ms, 9);
  const missing = await simulate(new Request('https://api.mccluster.org/v1/ai/ontology-refresh'), { statusMissing: true });
  assert.equal((await missing.response.json()).provisioned, false);
});
