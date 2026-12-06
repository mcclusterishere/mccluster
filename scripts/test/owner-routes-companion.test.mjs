import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createCompanion, FIXTURE } from '../staging/owner-routes-companion.mjs';

async function start(t) {
  const users = { owner: { id: 'o', role: 'owner' }, member: { id: 'm', role: 'viewer' } };
  const { server } = createCompanion({ verify: async token => users[token] || null });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  return async (method, p, token, body) => {
    const res = await fetch(base + p, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, header: res.headers.get('x-mccluster-fixture'), json: await res.json() };
  };
}

test('requires a real staging identity; members get member routes only; every answer is labeled fixture', async t => {
  const call = await start(t);
  assert.equal((await call('GET', '/v1/mnet/feed')).status, 401);
  const feed = await call('GET', '/v1/mnet/feed', 'member');
  assert.equal(feed.status, 200); assert.equal(feed.header, FIXTURE); assert.equal(feed.json.fixture, true); assert.ok(feed.json.items.length);
  for (const p of ['/v1/comms/threads', '/v1/sell/orders', '/v1/ai/approvals', '/v1/analytics/visitors']) assert.equal((await call('GET', p, 'member')).status, 403, p);
  for (const p of ['/v1/comms/threads', '/v1/comms/threads/t1/messages', '/v1/sell/orders', '/v1/social/accounts', '/v1/social/campaigns', '/v1/apps', '/v1/ai/approvals',
    '/v1/analytics/visitors', '/v1/analytics/regions', '/v1/analytics/errors', '/v1/intel/geo', '/v1/mnet/live', '/v1/mnet/missions']) assert.equal((await call('GET', p, 'owner')).status, 200, p);
});

test('approval decisions apply once', async t => {
  const call = await start(t);
  assert.equal((await call('POST', '/v1/ai/approvals/ap-1/decision', 'owner', { decision: 'maybe' })).status, 400);
  assert.equal((await call('POST', '/v1/ai/approvals/ap-1/decision', 'member', { decision: 'approve' })).status, 403);
  assert.equal((await call('POST', '/v1/ai/approvals/ap-1/decision', 'owner', { decision: 'approve' })).json.item.status, 'approved');
  assert.equal((await call('POST', '/v1/ai/approvals/ap-1/decision', 'owner', { decision: 'decline' })).status, 409);
});
