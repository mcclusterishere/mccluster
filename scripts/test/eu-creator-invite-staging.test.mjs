import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { handleEuCreatorInvite } from '../../workers/mccluster/src/eu-creator-invite.js';

test('creator link: scoped issue, preview, audience denial, identity and single-use downstream contract', async t => {
  const owner = '11111111-1111-4111-8111-111111111111';
  const guest = '22222222-2222-4222-8222-222222222222';
  const stranger = '33333333-3333-4333-8333-333333333333';
  const origin = 'https://private-stage.fixture.invalid';
  const env = { EU_CREATOR_INVITE_STAGE: 'private-staging', EU_CREATOR_STAGING_ORIGIN: origin,
    SUPABASE_URL: 'https://db.fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'server-only-fixture' };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let bound, used, expired = false, downstreamWrites = 0, checks = 0;
  const creator = { slug: 'creator-a', name: 'Creator A', state: 'valid', private_posts: [{ body: 'must never leave' }] };
  const visible = member => ({ ...creator, role: member });
  const next = state => Response.json({ state });
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), env.SUPABASE_URL + '/rest/v1/rpc/eu_creator_invite_rpc');
    assert.equal(options.headers.authorization, 'Bearer server-only-fixture');
    assert.equal(options.redirect, 'manual'); // workerd rejects 'error'; a 3xx is non-ok and declined
    const { p_action, p_hash, p_actor, p_slug } = JSON.parse(options.body);
    checks++;
    if (p_action === 'issue') {
      if (p_slug !== 'creator-a' || p_actor !== owner) return next('forbidden');
      assert.match(p_hash, /^[a-f0-9]{64}$/);
      bound = p_hash; used = null;
      return Response.json({ ...creator, expires_at: '2099-01-01T00:00:00Z' });
    }
    if (p_action === 'public') return next('not_found'); // creator didn't opt into public listing
    if (p_action === 'private') return p_slug === 'creator-a' && (p_actor === owner || p_actor === used)
      ? Response.json(visible(p_actor === owner ? 'owner' : 'viewer')) : next('forbidden');
    if (p_hash !== bound || (p_slug != null && p_slug !== 'creator-a')) return next('not_found');
    if (expired) return next('expired');
    if (p_action === 'inspect') return used ? next('used') : Response.json(creator);
    assert.equal(p_action, 'accept');
    if (used && used !== p_actor) return next('used');
    if (!used) { used = p_actor; downstreamWrites++; }
    return Response.json(visible('viewer'));
  };
  const identity = async req => {
    const identities = { owner, guest, stranger };
    const id = identities[req.headers.get('authorization')?.replace('Bearer ', '')];
    return id ? { id } : null;
  };
  const call = (path, { user, method = 'GET', code, slug, configuration = env } = {}) => handleEuCreatorInvite(
    new Request(origin + path, { method, headers: {
      ...(user ? { authorization: 'Bearer ' + user } : {}),
      ...(code ? { 'x-eu-invite': code } : {}),
      ...(slug ? { 'x-eu-workspace': slug } : {}),
    } }), configuration, identity);
  const issuance = '/v1/eu/workspaces/creator-a/invites';
  for (const configuration of [{ ...env, EU_CREATOR_INVITE_STAGE: '' }, { ...env, SUPABASE_URL: 'https://zmnhbrjyhxzhkxmhkexs.supabase.co' }]) {
    assert.equal((await call(issuance, { method: 'POST', user: 'owner', configuration })).status, 404);
  }
  assert.equal(checks, 0);
  assert.equal((await call(issuance, { method: 'POST', user: 'stranger' })).status, 403);
  const issued = await call(issuance, { method: 'POST', user: 'owner' });
  assert.equal(issued.status, 201);
  const { code, url, app_url } = await issued.json();
  assert.equal(createHash('sha256').update(code).digest('hex'), bound);
  assert.equal(new URL(url).search, '');
  assert.equal(new URL(url).hash, '#invite=' + code);
  assert.match(app_url, /workspace=creator-a$/);
  const view = await call('/w/creator-a');
  assert.equal(view.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await view.text(), /must never leave|Creator A|server-only-fixture/);
  assert.equal((await call('/v1/eu/workspaces/creator-a/public')).status, 404);
  const info = await (await call('/v1/eu/invite', { code, slug: 'creator-a' })).json();
  assert.deepEqual(info.workspace.public_posts, []);
  assert.doesNotMatch(JSON.stringify(info), /must never leave|private_posts/);
  assert.equal((await call('/v1/eu/invite/accept', { code, method: 'POST' })).status, 401);
  assert.equal((await call('/v1/eu/workspaces/creator-a/private', { user: 'guest' })).status, 403);
  assert.equal((await call('/v1/eu/invite/accept', { code, slug: 'creator-b', method: 'POST', user: 'guest' })).status, 404);
  assert.equal(downstreamWrites, 0);
  for (let i = 0; i < 2; i++) {
    const accepted = await call('/v1/eu/invite/accept', { code, slug: 'creator-a', method: 'POST', user: 'guest' });
    assert.deepEqual((await accepted.json()).role, 'member');
  }
  assert.equal(downstreamWrites, 1);
  assert.equal((await call('/v1/eu/invite/accept', { code, method: 'POST', user: 'stranger' })).status, 409);
  assert.equal((await call('/v1/eu/workspaces/creator-b/private', { user: 'guest' })).status, 403);
  const membership = await (await call('/v1/eu/workspaces/creator-a/private', { user: 'guest' })).json();
  assert.deepEqual(membership.permissions, ['read']);
  assert.doesNotMatch(JSON.stringify(membership), /must never leave/);
  expired = true;
  assert.equal((await call('/v1/eu/invite/accept', { code, method: 'POST', user: 'guest' })).status, 410);
});
