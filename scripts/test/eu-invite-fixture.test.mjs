import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createFixture, PASSWORD, FIXTURE } from '../staging/eu-invite-fixture.mjs';

async function start(t) {
  const fixture = createFixture();
  fixture.server.listen(0, '127.0.0.1'); await once(fixture.server, 'listening');
  t.after(() => fixture.server.close());
  const base = `http://127.0.0.1:${fixture.server.address().port}`;
  const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, header: res.headers.get('x-mccluster-fixture'), json: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null, text };
  };
  const signIn = async email => (await call('POST', '/auth/v1/token', { body: { email, password: PASSWORD } })).json.access_token;
  return { call, signIn, fixture };
}

test('one artist invites one fan: public preview, sign-in, member-only join, landing workspace', async t => {
  const { call, signIn } = await start(t);
  const preview = await call('GET', '/w/nova-reign?invite=nova-fan-invite');
  assert.equal(preview.status, 200); assert.equal(preview.header, FIXTURE);
  assert.match(preview.text, /STAGING FIXTURE/); assert.match(preview.text, /mcclusterstaging:\/\/invite\/nova-fan-invite/); assert.match(preview.text, /Reopen this invite/);
  assert.doesNotMatch(preview.text, /Members: demo/, 'the public preview never shows members-only posts');
  assert.equal((await call('GET', '/v1/eu/invites/nova-fan-invite')).json.state, 'valid');
  assert.equal((await call('POST', '/v1/eu/invites/nova-fan-invite/accept')).status, 401, 'accepting requires sign-in');
  assert.equal((await call('POST', '/auth/v1/token', { body: { email: 'jordan@member.fixture.invalid', password: 'wrong' } })).status, 401);
  const fan = await signIn('jordan@member.fixture.invalid');
  const joined = await call('POST', '/v1/eu/invites/nova-fan-invite/accept', { token: fan });
  assert.equal(joined.status, 200); assert.equal(joined.json.role, 'member'); assert.equal(joined.json.workspace.slug, 'nova-reign');
  const priv = await call('GET', '/v1/eu/workspaces/nova-reign/private', { token: fan });
  assert.equal(priv.json.role, 'member'); assert.deepEqual(priv.json.permissions, ['read']); assert.equal(priv.json.private_posts.length, 1);
  const me = (await call('GET', '/v1/workspaces/me', { token: fan })).json;
  assert.deepEqual(me.workspaces.map(w => [w.slug, w.role, w.kind]), [['nova-reign', 'viewer', 'creator']], 'production shape; members use the existing viewer role');
  assert.equal((await call('POST', '/v1/eu/invites/nova-fan-invite/accept', { token: fan })).status, 200, 'reopening an accepted invite returns to the workspace');
});

test('member permissions only, and no access to another workspace’s private data', async t => {
  const { call, signIn } = await start(t);
  const fan = await signIn('jordan@member.fixture.invalid'), nova = await signIn('nova@creator.fixture.invalid'), dex = await signIn('dex@creator.fixture.invalid');
  await call('POST', '/v1/eu/invites/nova-fan-invite/accept', { token: fan });
  assert.equal((await call('POST', '/v1/eu/workspaces/nova-reign/invites', { token: fan })).status, 403, 'a member cannot invite');
  const deny = await call('GET', '/v1/eu/workspaces/dex-atlas/private', { token: fan });
  assert.equal(deny.status, 403); assert.doesNotMatch(JSON.stringify(deny.json), /North Line/);
  assert.equal((await call('GET', '/v1/eu/workspaces/dex-atlas/private', { token: nova })).status, 403, 'creator A cannot read creator B’s private data');
  assert.equal((await call('GET', '/v1/eu/workspaces/nova-reign/private', { token: dex })).status, 403, 'creator B cannot read creator A’s private data');
  assert.equal((await call('GET', '/v1/eu/workspaces/dex-atlas/private', { token: dex })).json.role, 'owner');
  const minted = await call('POST', '/v1/eu/workspaces/dex-atlas/invites', { token: dex });
  assert.equal(minted.status, 201); assert.match(minted.json.app_url, /^mcclusterstaging:\/\/invite\//);
  assert.equal((await call('POST', '/v1/eu/workspaces/nova-reign/invites', { token: dex })).status, 403, 'creator B cannot invite into A');
});

test('expired and reused invitations are refused', async t => {
  const { call, signIn } = await start(t);
  const fan = await signIn('jordan@member.fixture.invalid'), dex = await signIn('dex@creator.fixture.invalid');
  assert.equal((await call('GET', '/v1/eu/invites/nova-expired-invite')).json.state, 'expired');
  assert.equal((await call('POST', '/v1/eu/invites/nova-expired-invite/accept', { token: fan })).status, 410);
  assert.match((await call('GET', '/w/nova-reign?invite=nova-expired-invite')).text, /has expired/);
  await call('POST', '/v1/eu/invites/nova-fan-invite/accept', { token: fan });
  assert.equal((await call('POST', '/v1/eu/invites/nova-fan-invite/accept', { token: dex })).status, 409, 'a single-use link cannot be reused by someone else');
  assert.equal((await call('GET', '/v1/eu/invites/no-such-code')).json.state, 'not_found');
});

test('visitor home: saved artists persist; discovery is opt-in and lists only discoverable creators', async t => {
  const { call, signIn } = await start(t);
  const fan = await signIn('jordan@member.fixture.invalid');
  assert.equal((await call('GET', '/v1/eu/discover', { token: fan })).status, 403, 'discovery is off by default');
  await call('PUT', '/v1/eu/me/saved/nova-reign', { token: fan });
  const home = (await call('GET', '/v1/eu/me/home', { token: fan })).json;
  assert.deepEqual(home.saved_artists.map(a => a.slug), ['nova-reign']); assert.equal(home.discovery_opt_in, false);
  await call('PUT', '/v1/eu/me/discovery', { token: fan, body: { opt_in: true } });
  assert.deepEqual((await call('GET', '/v1/eu/discover', { token: fan })).json.artists.map(a => a.slug), ['nova-reign'], 'Dex Atlas did not opt in to discovery');
  await call('DELETE', '/v1/eu/me/saved/nova-reign', { token: fan });
  assert.deepEqual((await call('GET', '/v1/eu/me/home', { token: fan })).json.saved_artists, []);
});

test('creator studio: only the owner edits a draft; the public page changes only after publish', async t => {
  const { call, signIn } = await start(t);
  const nova = await signIn('nova@creator.fixture.invalid'), dex = await signIn('dex@creator.fixture.invalid'), fan = await signIn('jordan@member.fixture.invalid');
  await call('POST', '/v1/eu/invites/nova-fan-invite/accept', { token: fan });
  const draft = { name: 'Nova Reign', tagline: 'Satellite Heart tour, spring 2027.', brand: { accent: '#7cf2c8', ink: '#061512', surface: '#0f2a24' }, discoverable: false,
    announcement: { title: 'Tour dates are live', body: 'Members get presale first.' } };
  for (const token of [fan, dex]) assert.equal((await call('PUT', '/v1/eu/workspaces/nova-reign/studio', { token, body: draft })).status, 403, 'members and other creators cannot edit');
  assert.equal((await call('PUT', '/v1/eu/workspaces/nova-reign/studio', { token: nova, body: { ...draft, brand: { accent: 'red' } } })).status, 400);
  const saved = await call('PUT', '/v1/eu/workspaces/nova-reign/studio', { token: nova, body: draft });
  assert.equal(saved.status, 200); assert.equal(saved.json.has_unpublished_changes, true);
  assert.equal((await call('GET', '/v1/eu/workspaces/nova-reign/public')).json.workspace.brand.accent, '#ff6f61', 'draft is not public');
  const pub = await call('POST', '/v1/eu/workspaces/nova-reign/studio/publish', { token: nova });
  assert.equal(pub.status, 200);
  const live = (await call('GET', '/v1/eu/workspaces/nova-reign/public')).json.workspace;
  assert.equal(live.brand.accent, '#7cf2c8'); assert.equal(live.public_posts[0].title, 'Tour dates are live');
  assert.match((await call('GET', '/w/nova-reign')).text, /#7cf2c8/, 'hosted preview uses the published brand');
  await call('PUT', '/v1/eu/me/discovery', { token: fan, body: { opt_in: true } });
  assert.deepEqual((await call('GET', '/v1/eu/discover', { token: fan })).json.artists, [], 'unlisting removes the creator from discovery');
  assert.deepEqual((await call('GET', '/v1/eu/me/home', { token: nova })).json.owned.map(w => w.slug), ['nova-reign']);
});
