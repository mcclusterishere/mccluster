import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ resolve(s, c, n) { if (s === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true }; return n(s, c); }, load(u, c, n) { if (/\.html$/.test(u)) return { format: 'module', source: 'export default ' + JSON.stringify(readFileSync(new URL(u), 'utf8')) + ';', shortCircuit: true }; return n(u, c); } });
const { default: core } = await import('../src/index.js');
import { handleAppExperience, normalizeSections, webUrls, APP_EXPERIENCE_SECTIONS } from '../src/app-experience.js';
import { PLATFORM_ORIGIN } from '../src/platform/hosts.generated.js';

const UID = '11111111-1111-4111-8111-111111111111';
const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'key' };
const URL_ = 'https://api.mccluster.org/v1/app/experience';
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
const owner = async () => ({ id: UID });
const notOwner = async () => { throw Object.assign(new Error('McCluster house owner access required'), { status: 403 }); };
const anonymous = async () => { throw Object.assign(new Error('Authentication required'), { status: 401 }); };
const patch = (body) => new Request(URL_, { method: 'PATCH', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('only the four sections, each native or web; everything else reads as native', () => {
  assert.deepEqual(APP_EXPERIENCE_SECTIONS, ['play', 'home', 'world', 'uprise']);
  assert.deepEqual(normalizeSections({ play: 'web', world: 'bogus', control: 'web' }), { play: 'web', home: 'native', world: 'native', uprise: 'native' });
  assert.deepEqual(normalizeSections(null), { play: 'native', home: 'native', world: 'native', uprise: 'native' });
});

test('web pages come from the generated site origin, one per section', () => {
  const urls = webUrls();
  assert.deepEqual(Object.keys(urls), APP_EXPERIENCE_SECTIONS);
  for (const u of Object.values(urls)) assert.ok(u.startsWith(PLATFORM_ORIGIN.replace(/\/$/, '') + '/'), u);
  assert.match(urls.play, /\/listen\.html$/);
  assert.match(urls.home, /\/index\.html$/, 'M is the front door, not the World at the root');
});

test('the public read returns the saved setting, cacheable, without authentication', async () => {
  let called = null;
  const res = await handleAppExperience(new Request(URL_), env, { requireHouseOwner: notOwner, fetchImpl: async (url, init) => {
    called = { url: String(url), init };
    return json({ sections: { play: 'web', home: 'native', world: 'web', uprise: 'native' }, updated_at: '2026-12-06T10:00:00Z' });
  } });
  assert.equal(res.status, 200);
  assert.equal(called.url, 'https://sb.test/rest/v1/rpc/app_experience_get');
  assert.equal(called.init.redirect, 'manual');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
  const body = await res.json();
  assert.deepEqual(body.sections, { play: 'web', home: 'native', world: 'web', uprise: 'native' });
  assert.equal(body.source, 'owner');
  assert.equal(body.owner_area, 'native');
  assert.equal(body.updated_at, '2026-12-06T10:00:00Z');
});

test('a failed or not-applied read answers native everywhere instead of breaking the app', async () => {
  for (const fetchImpl of [async () => json({ code: 'PGRST202' }, 404), async () => { throw new Error('offline'); }, async () => new Response('', { status: 302, headers: { location: 'https://elsewhere.test' } })]) {
    const res = await handleAppExperience(new Request(URL_), env, { fetchImpl });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.source, 'default');
    assert.deepEqual(body.sections, { play: 'native', home: 'native', world: 'native', uprise: 'native' });
  }
});

test('only the house owner may change a section, before the database is reached', async () => {
  const neverDb = async () => { throw new Error('the database must not be reached'); };
  assert.equal((await handleAppExperience(patch({ section: 'play', mode: 'web' }), env, { requireHouseOwner: anonymous, fetchImpl: neverDb })).status, 401);
  assert.equal((await handleAppExperience(patch({ section: 'play', mode: 'web' }), env, { requireHouseOwner: notOwner, fetchImpl: neverDb })).status, 403);
});

test('unknown sections and modes are refused, and Control is never a section', async () => {
  const neverDb = async () => { throw new Error('the database must not be reached'); };
  for (const body of [{ section: 'control', mode: 'web' }, { section: 'owner', mode: 'web' }, { section: 'play', mode: 'hybrid' }, { section: 'play' }, {}, null]) {
    const res = await handleAppExperience(patch(body), env, { requireHouseOwner: owner, fetchImpl: neverDb });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});

test('an owner change goes to the owner-checked database function with the actor, and returns the new state', async () => {
  let sent = null;
  const res = await handleAppExperience(patch({ section: 'world', mode: 'web' }), env, { requireHouseOwner: owner, fetchImpl: async (url, init) => {
    sent = { url: String(url), body: JSON.parse(init.body), redirect: init.redirect };
    return json({ sections: { play: 'native', home: 'native', world: 'web', uprise: 'native' }, updated_at: '2026-12-06T11:00:00Z' });
  } });
  assert.equal(res.status, 200);
  assert.equal(sent.url, 'https://sb.test/rest/v1/rpc/app_experience_set');
  assert.deepEqual(sent.body, { p_actor: UID, p_section: 'world', p_mode: 'web' });
  assert.equal(sent.redirect, 'manual');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal((await res.json()).sections.world, 'web');
});

test('before the SQL is applied a change is 503 APP_EXPERIENCE_NOT_APPLIED, never a pretend save', async () => {
  for (const reply of [json({ code: 'PGRST202', message: 'Could not find the function' }, 404), json({ code: '42883' }, 400)]) {
    const res = await handleAppExperience(patch({ section: 'play', mode: 'web' }), env, { requireHouseOwner: owner, fetchImpl: async () => reply });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).code, 'APP_EXPERIENCE_NOT_APPLIED');
  }
  const refused = await handleAppExperience(patch({ section: 'play', mode: 'web' }), env, { requireHouseOwner: owner, fetchImpl: async () => json({ code: '42501' }, 403) });
  assert.equal(refused.status, 403);
});

test('other methods are refused and other paths are not handled', async () => {
  assert.equal((await handleAppExperience(new Request(URL_, { method: 'DELETE' }), env, {})).status, 405);
  assert.equal(await handleAppExperience(new Request('https://api.mccluster.org/v1/app/other'), env, {}), null);
});

test('the Worker routes the path: an anonymous PATCH is refused, an anonymous GET is answered', async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.endsWith('/rpc/app_experience_get')) return json({ sections: { play: 'web' }, updated_at: null });
      if (s.endsWith('/auth/v1/user')) return json({ message: 'invalid' }, 401);
      throw new Error('unexpected upstream: ' + s);
    };
    const read = await core.fetch(new Request(URL_), env);
    assert.equal(read.status, 200);
    assert.equal((await read.json()).sections.play, 'web');
    const write = await core.fetch(new Request(URL_, { method: 'PATCH', body: JSON.stringify({ section: 'play', mode: 'native' }), headers: { 'content-type': 'application/json' } }), env);
    assert.equal(write.status, 401);
  } finally { globalThis.fetch = original; }
});
