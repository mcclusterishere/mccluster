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

/* Release consent (owner decision 2026-11-29): a master is released only with the release consent of everyone who
   recorded a take in it; asking and approving both check it. */
const TAKE_A = '22222222-2222-4222-8222-2222222222a1';
const TAKE_B = '22222222-2222-4222-8222-2222222222b1';
const MASTER = '33333333-3333-4333-8333-333333333331';
const OTHER = '00000000-0000-4000-8000-0000000000c3';
function releaseDb({ takes, consents }) {
  const writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const path = url.pathname.replace('/rest/v1/', '');
    const method = init.method || 'GET';
    const j = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    const idEq = (url.searchParams.get('id') || '').replace(/^eq\./, '');
    if (method !== 'GET') { writes.push({ path, method, query: url.search, body: init.body && JSON.parse(init.body) }); return j(path === 'creator_studio_release_requests' ? [{ id: 'r1' }] : [{}], 201); }
    if (path === 'creator_studio_projects') return j([{ id: PROJECT, title: 'Demo', synthetic: true, archived_at: null }]);
    if (path === 'creator_studio_project_members') return j([{ role: 'participant', revoked_at: null }]);
    if (path === 'orgs') return j([{ id: '99999999-9999-4999-8999-999999999999' }]);
    if (path === 'creator_studio_assets') return j([{ id: MASTER, project_id: PROJECT, kind: 'master', status: 'ready', version: 1, source_take_ids: [TAKE_A, TAKE_B] }]);
    if (path === 'creator_studio_takes') return j(takes.filter((t) => !idEq || idEq.startsWith('in.') ? (!idEq || idEq.includes(t.id)) : t.id === idEq));
    if (path === 'creator_studio_take_release_consents') { const tid = (url.searchParams.get('take_id') || '').replace(/^eq\./, ''); return j(consents.filter((c) => !tid || tid.startsWith('in.') || c.take_id === tid)); }
    if (path === 'creator_studio_release_requests') return j([]);
    return j([]);
  };
  return writes;
}
const ready = (id, by = MEMBER) => ({ id, label: `Take ${id.slice(-2)}`, status: 'ready', created_by: by, project_id: PROJECT });

test('release: refused until every recorder of a take in the master consents; withdrawn takes or consents block it', async () => {
  const ask = () => handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/release-requests`, { master_asset_id: MASTER, title: 'Single' }), env, as(MEMBER));
  let writes = releaseDb({ takes: [ready(TAKE_A), ready(TAKE_B, OTHER)], consents: [{ take_id: TAKE_A, withdrawn_at: null }] });
  let r = await ask(); let b = await r.json();
  assert.equal(r.status, 409); assert.equal(b.detail.state, 'release_consent_missing');
  assert.deepEqual(b.detail.blockers.map((x) => [x.take_id, x.reason]), [[TAKE_B, 'release_consent_missing']]);
  assert.equal(writes.filter((w) => w.path === 'creator_studio_release_requests').length, 0, 'nothing is requested');
  releaseDb({ takes: [ready(TAKE_A), { ...ready(TAKE_B, OTHER), status: 'withdrawn' }], consents: [{ take_id: TAKE_A, withdrawn_at: null }, { take_id: TAKE_B, withdrawn_at: null }] });
  b = await (await ask()).json(); assert.deepEqual(b.detail.blockers.map((x) => x.reason), ['take_withdrawn']);
  releaseDb({ takes: [ready(TAKE_A), ready(TAKE_B, OTHER)], consents: [{ take_id: TAKE_A, withdrawn_at: '2026-11-29T10:00:00Z' }, { take_id: TAKE_B, withdrawn_at: null }] });
  b = await (await ask()).json(); assert.deepEqual(b.detail.blockers.map((x) => x.reason), ['release_consent_withdrawn']);
  writes = releaseDb({ takes: [ready(TAKE_A), ready(TAKE_B, OTHER)], consents: [{ take_id: TAKE_A, withdrawn_at: null }, { take_id: TAKE_B, withdrawn_at: null }] });
  r = await ask(); assert.equal(r.status, 200);
  assert.equal(writes.filter((w) => w.path === 'creator_studio_release_requests').length, 1);
});

test('release consent: only the recorder, only the current statement, and withdrawal is final', async () => {
  const { RELEASE_CONSENT_VERSION, releaseConsent } = await import('../src/hq/studio.js');
  const rc = await releaseConsent();
  assert.equal(rc.version, RELEASE_CONSENT_VERSION); assert.match(rc.sha256, /^[0-9a-f]{64}$/);
  const give = (who, body) => handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/takes/${TAKE_A}/release-consent`, body), env, as(who));
  releaseDb({ takes: [ready(TAKE_A)], consents: [] });
  assert.equal((await give(OTHER, { accepted: true, version: rc.version, sha256: rc.sha256 })).status, 403, 'not the recorder');
  assert.equal((await give(MEMBER, { accepted: true, version: rc.version, sha256: 'f'.repeat(64) })).status, 400, 'a stale statement');
  let writes = releaseDb({ takes: [ready(TAKE_A)], consents: [] });
  let r = await give(MEMBER, { accepted: true, version: rc.version, sha256: rc.sha256 });
  assert.equal(r.status, 200);
  const row = writes.find((w) => w.path === 'creator_studio_take_release_consents').body;
  assert.deepEqual([row.take_id, row.user_id, row.consent_version, row.consent_statement_sha256], [TAKE_A, MEMBER, rc.version, rc.sha256]);
  releaseDb({ takes: [ready(TAKE_A)], consents: [{ take_id: TAKE_A, withdrawn_at: '2026-11-29T10:00:00Z' }] });
  r = await give(MEMBER, { accepted: true, version: rc.version, sha256: rc.sha256 });
  assert.equal(r.status, 409); assert.equal((await r.json()).detail.state, 'release_consent_withdrawn');
  releaseDb({ takes: [{ ...ready(TAKE_A), status: 'withdrawn' }], consents: [] });
  assert.equal((await give(MEMBER, { accepted: true, version: rc.version, sha256: rc.sha256 })).status, 409, 'a withdrawn take');
  writes = releaseDb({ takes: [ready(TAKE_A)], consents: [{ take_id: TAKE_A, withdrawn_at: null }] });
  r = await handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/takes/${TAKE_A}/release-consent/withdraw`, {}), env, as(MEMBER));
  assert.equal(r.status, 200); assert.equal((await r.json()).release_consent, 'withdrawn');
  assert.ok(writes.find((w) => w.path === 'creator_studio_take_release_consents' && w.method === 'PATCH').body.withdrawn_at);
});

test('a mix may only name ready takes of its own project as its sources', async () => {
  releaseDb({ takes: [ready(TAKE_A)], consents: [] });
  const r = await handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/assets`, { kind: 'master', content_type: 'audio/wav', byte_size: 100, source_take_ids: [TAKE_A, TAKE_B] }), env, as(MEMBER));
  assert.equal(r.status, 409); assert.equal((await r.json()).detail.state, 'source_take_unavailable');
  const beat = await handleHq(req('POST', `/v1/hq/studio/projects/${PROJECT}/assets`, { kind: 'beat', content_type: 'audio/wav', byte_size: 100, source_take_ids: [TAKE_A] }), env, as(MEMBER));
  assert.equal(beat.status, 400, 'only masters and stems carry sources');
});

test('the owner cannot approve a release once a recorder has withdrawn release consent', async () => {
  const owner = { authUser: async () => ({ id: OTHER }), requireHouseOwner: async () => ({ id: OTHER }) };
  const REQ = '44444444-4444-4444-8444-444444444441';
  const base = releaseDb({ takes: [ready(TAKE_A), ready(TAKE_B, OTHER)], consents: [{ take_id: TAKE_A, withdrawn_at: null }, { take_id: TAKE_B, withdrawn_at: '2026-11-29T11:00:00Z' }] });
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.pathname.endsWith('/creator_studio_release_requests') && (init.method || 'GET') === 'GET') return new Response(JSON.stringify([{ id: REQ, project_id: PROJECT, master_asset_id: MASTER, status: 'requested' }]), { status: 200 });
    return inner(input, init);
  };
  const r = await handleHq(req('POST', `/v1/hq/studio/release-control/${REQ}/decide`, { decision: 'approved' }), env, owner);
  const b = await r.json();
  assert.equal(r.status, 409); assert.deepEqual(b.detail.blockers.map((x) => x.reason), ['release_consent_withdrawn']);
  assert.equal(base.filter((w) => w.path === 'creator_studio_release_requests').length, 0, 'the request stays undecided');
  const declined = await handleHq(req('POST', `/v1/hq/studio/release-control/${REQ}/decide`, { decision: 'declined' }), env, owner);
  assert.equal(declined.status, 200, 'declining is always possible');
});

test('signed-in creator can create a private DAW project directly from Creator Studio', async () => {
  globalThis.fetch = async () => { throw new Error('no db call'); };
  assert.equal((await handleHq(req('POST', '/v1/hq/studio/projects', { title: 'My Session' }, false), env, as(null))).status, 401);

  const writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const path = url.pathname.replace('/rest/v1/', '');
    const method = init.method || 'GET';
    const j = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (method !== 'GET') {
      writes.push({ path, method, body: init.body && JSON.parse(init.body) });
      return j([{ id: 'x', created_at: '2026-12-05T00:00:00Z' }], 201);
    }
    if (path === 'orgs') return j([{ id: '99999999-9999-4999-8999-999999999999' }]);
    return j([]);
  };

  assert.equal((await handleHq(req('POST', '/v1/hq/studio/projects', { title: 'ab' }), env, as(MEMBER))).status, 400);

  const created = await handleHq(req('POST', '/v1/hq/studio/projects', { title: 'Night Session' }), env, as(MEMBER));
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.ok, true);
  assert.equal(body.project.title, 'Night Session');
  assert.equal(body.project.role, 'owner');
  assert.match(body.project.id, /^[0-9a-f-]{36}$/i);
  const projRow = writes.find((w) => w.path === 'creator_studio_projects')?.body;
  const memRow = writes.find((w) => w.path === 'creator_studio_project_members')?.body;
  assert.equal(projRow?.created_by, MEMBER);
  assert.equal(memRow?.user_id, MEMBER);
  assert.equal(memRow?.role, 'owner');
});
