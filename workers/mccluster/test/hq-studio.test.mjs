import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHq, publicDirectory } from '../src/hq/stations.js';
import { validSession } from '../src/hq/studio.js';
import { emptySession, addAudioClip } from '../../../js/creator-daw/session.mjs';

const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'service' };
const PROJECT = '11111111-1111-4111-8111-111111111111';
const MEMBER = '00000000-0000-4000-8000-0000000000b2';
const notOwner = async () => { throw Object.assign(new Error('McCluster house owner access required'), { status: 403 }); };
const as = (id) => ({ authUser: async () => (id ? { id } : null), requireHouseOwner: notOwner });
const req = (method, path, body, auth = true) => new Request(`https://api.mccluster.org${path}`, { method, headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer x' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });

function fakeDb({ member = true, revoked = false, latest = 2 } = {}) {
  const writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const path = url.pathname.replace('/rest/v1/', '');
    const j = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (path === 'creator_studio_projects') return j([{ id: PROJECT, title: 'Demo', synthetic: true, archived_at: null }]);
    if (path === 'creator_studio_project_members') return j(member ? [{ role: 'participant', revoked_at: revoked ? '2026-11-29T00:00:00Z' : null }] : []);
    if (path === 'creator_studio_sessions' && (init.method || 'GET') === 'GET') return j(latest ? [{ version: latest, session: emptySession(), saved_at: '2026-11-29T00:00:00Z', saved_by: MEMBER }] : []);
    if ((init.method || 'GET') !== 'GET') { writes.push({ path, body: init.body && JSON.parse(init.body) }); return j([{ id: 'x' }], 201); }
    if (path === 'orgs') return j([{ id: '99999999-9999-4999-8999-999999999999' }]);
    return j([]);
  };
  return writes;
}

test('a session must be a bounded object whose clips sit on its own tracks', () => {
  const s = emptySession();
  assert.ok(validSession(s));
  const { session } = addAudioClip(s, { trackId: s.tracks[1].id, startBeat: 0, source: { takeId: '22222222-2222-4222-8222-222222222222' }, durationSec: 3 });
  assert.ok(validSession(session));
  assert.throws(() => validSession({ ...session, clips: [{ ...session.clips[0], trackId: 'elsewhere' }] }), /every clip/);
  assert.throws(() => validSession({ ...s, tempo: 900 }), /tempo/);
  assert.throws(() => validSession({ ...s, tracks: Array(65).fill(s.tracks[0]) }), /too large/);
  assert.throws(() => validSession({ ...session, clips: [{ ...session.clips[0], source: { takeId: '../../etc' } }] }), /UUID/);
});

test('project routes refuse before any database read when signed out', async () => {
  globalThis.fetch = async () => { throw new Error('no database call is expected'); };
  for (const [m, p] of [['GET', `/v1/hq/studio/projects/${PROJECT}`], ['POST', `/v1/hq/studio/projects/${PROJECT}/session`], ['POST', `/v1/hq/studio/projects/${PROJECT}/takes`], ['GET', '/v1/hq/studio/projects']]) {
    const r = await handleHq(req(m, p, m === 'POST' ? {} : undefined, false), env, as(null));
    assert.equal(r.status, 401, `${m} ${p}`);
  }
});

test('a non-member and a revoked member get nothing from the project', async () => {
  fakeDb({ member: false });
  let r = await handleHq(req('GET', `/v1/hq/studio/projects/${PROJECT}`), env, as(MEMBER));
  assert.equal(r.status, 403); assert.equal((await r.json()).detail.reason, 'not_assigned');
  fakeDb({ revoked: true });
  r = await handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/assets/22222222-2222-4222-8222-222222222222/play`, {}), env, as(MEMBER));
  assert.equal(r.status, 403); assert.equal((await r.json()).detail.reason, 'revoked');
});

test('saving on an old version is refused; saving on the latest appends the next version', async () => {
  let writes = fakeDb({ latest: 2 });
  let r = await handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/session`, { base_version: 1, session: emptySession() }), env, as(MEMBER));
  assert.equal(r.status, 409); assert.equal((await r.json()).detail.latest_version, 2);
  assert.equal(writes.filter((w) => w.path === 'creator_studio_sessions').length, 0);
  writes = fakeDb({ latest: 2 });
  r = await handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/session`, { base_version: 2, session: emptySession(), note: 'mix pass' }), env, as(MEMBER));
  assert.equal(r.status, 200);
  const saved = writes.find((w) => w.path === 'creator_studio_sessions').body;
  assert.equal(saved.version, 3); assert.equal(saved.saved_by, MEMBER); assert.match(saved.session_sha256, /^[0-9a-f]{64}$/);
});

test('assets: audio for beats and masters, images for artwork, nothing else', async () => {
  fakeDb();
  const post = (body) => handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/assets`, body), env, as(MEMBER));
  assert.equal((await post({ kind: 'beat', content_type: 'image/png', byte_size: 10 })).status, 400);
  assert.equal((await post({ kind: 'artwork', content_type: 'audio/wav', byte_size: 10 })).status, 400);
  assert.equal((await post({ kind: 'master', content_type: 'application/zip', byte_size: 10 })).status, 400);
  assert.equal((await post({ kind: 'master', content_type: 'audio/wav', byte_size: 200 * 1024 * 1024 })).status, 413);
});

test('release control is the house owner only; the Release Wall is public and lists only published rows', async () => {
  globalThis.fetch = async (input) => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    if (u.pathname.endsWith('/creator_tracks')) { assert.equal(u.searchParams.get('status'), 'eq.published'); return new Response(JSON.stringify([{ id: 'a', title: 'Night Shift' }])); }
    return new Response('[]');
  };
  let r = await handleHq(req('GET', '/v1/hq/studio/release-control'), env, as(MEMBER));
  assert.equal(r.status, 403);
  r = await handleHq(req('GET', '/v1/hq/studio/releases', undefined, false), env, as(null));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).catalog.creator_releases[0].title, 'Night Shift');
  r = await handleHq(req('GET', '/v1/hq/stations/f4-release-wall', undefined, false), env, as(null));
  assert.equal(r.status, 200, 'the Release Wall opens signed out');
  assert.equal((await r.json()).view.kind, 'music_catalog');
});

test('every Floor 4 object is a live station once provisioned; the release views need no binding', async () => {
  globalThis.fetch = async () => new Response('[]');
  const dir = await publicDirectory(env);
  const f4 = Object.fromEntries(dir.floors.find((f) => f.id === 'F4').stations.map((s) => [s.id, s]));
  assert.equal(f4['f4-release-wall'].status, 'live');
  assert.equal(f4['f4-release-control'].status, 'live');
  for (const id of ['f4-recording-room', 'f4-edit-desk', 'f4-listening-wall', 'f4-archive', 'f4-brand-desk', 'f4-gear-locker']) assert.deepEqual([f4[id].status, f4[id].reason], ['gated', 'not_bound'], id);
});
