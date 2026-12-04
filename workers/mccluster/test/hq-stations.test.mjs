import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHq, HQ_PATH, publicDirectory, stationById, CONSENT_STATEMENT, CONSENT_VERSION, sha256Hex } from '../src/hq/stations.js';
import MAP from '../../../docs/design/equity-uprise-building/production/hq-module-training-map-v1.json' with { type: 'json' };

const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'service', ALLOWED_ORIGINS: 'https://matthew.mccluster.org' };
const nobody = async () => null;
const user = async () => ({ id: '00000000-0000-4000-8000-0000000000b2' });
const notOwner = async () => { throw Object.assign(new Error('McCluster house owner access required'), { status: 403 }); };
const call = (method, path, options, e = env) => handleHq(new Request(`https://api.mccluster.org${path}`, { method, headers: { 'content-type': 'application/json' } }), e, options);

test('the HQ handler only answers under /v1/hq', async () => {
  assert.equal(await call('GET', '/v1/prim3/learning', { authUser: nobody, requireHouseOwner: notOwner }), null);
  assert.equal(HQ_PATH, '/v1/hq');
});

test('the directory works without a database and never claims live', async () => {
  const dir = await publicDirectory({});
  const all = dir.floors.flatMap((f) => f.stations);
  assert.equal(all.length, MAP.stations.length);
  for (const s of all) {
    if (s.route) assert.deepEqual([s.status, s.reason], ['gated', 'not_provisioned'], s.id);
    else assert.equal(s.status, 'not_wired', s.id);
  }
  const res = await call('GET', '/v1/hq/stations', { authUser: nobody, requireHouseOwner: notOwner }, {});
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /max-age=30/);
});

test('every wired station has one route, keyed by its own id, and a kind the Worker serves', () => {
  for (const s of MAP.stations) {
    if (s.wiring.state === 'wired') {
      assert.equal(s.wiring.route, `/hq/station.html?id=${s.id}`);
      assert.ok(['creator_studio_project', 'hseep_exercise', 'music_catalog', 'release_control'].includes(s.wiring.kind), s.id);
      if (!['f4-brand-desk', 'f4-gear-locker'].includes(s.id)) assert.ok(s.screen, `${s.id} is reachable from a 3D screen`);
    } else {
      assert.equal(s.wiring.state, 'not-wired');
      assert.equal(s.wiring.route, null);
    }
    assert.ok(s.wiring.note.length > 10, `${s.id} says why`);
  }
  assert.deepEqual(MAP.stations.filter((s) => s.wiring.state === 'wired').map((s) => s.id).sort(), ['f1-orientation', 'f4-archive', 'f4-brand-desk', 'f4-edit-desk', 'f4-gear-locker', 'f4-listening-wall', 'f4-recording-room', 'f4-release-control', 'f4-release-wall', 'f5-source-review', 'f6-tabletop-briefing']);
  assert.equal(stationById('f4-listening-wall').wiring.kind, 'creator_studio_project');
  assert.equal(stationById('f4-listening-wall').wiring.step, 'listen');
  assert.equal(stationById('f4-recording-room').wiring.kind, 'creator_studio_project');
});

test('refusals come before any database read: malformed, unknown, not wired, signed out', async () => {
  globalThis.fetch = async () => { throw new Error('no database call is expected here'); };
  const o = { authUser: nobody, requireHouseOwner: notOwner };
  let r = await call('GET', '/v1/hq/stations/NOT_AN_ID', o);
  assert.equal(r.status, 404);
  r = await call('GET', '/v1/hq/stations/f4-made-up-station', o);
  assert.equal(r.status, 404);
  r = await call('GET', '/v1/hq/stations/f2-issue-desk', o);
  assert.equal(r.status, 409);
  assert.equal((await r.json()).detail.state, 'not_wired');
  r = await call('GET', '/v1/hq/stations/f4-recording-room', o);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).detail.state, 'signed_out');
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  r = await call('POST', '/v1/hq/stations/f4-recording-room/takes', o);
  assert.equal(r.status, 401);
});

test('owner controls are the house owner check, nothing else', async () => {
  globalThis.fetch = async () => { throw new Error('no database call is expected here'); };
  for (const [m, p] of [['GET', '/v1/hq/admin/state'], ['POST', '/v1/hq/admin/projects'], ['POST', '/v1/hq/admin/stations/f4-recording-room/binding'], ['POST', '/v1/hq/admin/exercises']]) {
    const r = await call(m, p, { authUser: user, requireHouseOwner: notOwner });
    assert.equal(r.status, 403, `${m} ${p}`);
  }
});

test('without the auth hooks the handler fails closed', async () => {
  const r = await call('GET', '/v1/hq/stations/f4-recording-room', {});
  assert.equal(r.status, 503);
});

test('the consent the booth shows is versioned and digested', async () => {
  assert.match(CONSENT_VERSION, /^[a-z0-9][a-z0-9.-]{2,63}$/);
  assert.match(await sha256Hex(CONSENT_STATEMENT), /^[0-9a-f]{64}$/);
  assert.match(CONSENT_STATEMENT, /Only active members of this project can play it back/);
});

/* ---------- the booth's take lifecycle and the playback-only wall, against an in-memory PostgREST ---------- */
const PROJECT = '11111111-1111-4111-8111-111111111111';
const MEMBER = '00000000-0000-4000-8000-0000000000b2';
const OTHER = '00000000-0000-4000-8000-0000000000d1';
const OWNER = '00000000-0000-4000-8000-0000000000a1';
const T_MINE = '22222222-2222-4222-8222-222222222222';
const T_OTHER = '33333333-3333-4333-8333-333333333333';
const T_GONE = '44444444-4444-4444-8444-444444444444';
function fakeDb() {
  const take = (id, by, status) => ({ id, project_id: PROJECT, created_by: by, label: `Take ${id.slice(0, 2)}`, status, created_at: '2026-11-29T00:00:00Z', duration_ms: 1000, byte_size: 2048, content_type: 'audio/webm', consent_version: 'hq-booth-test-take-v1', consented_at: '2026-11-29T00:00:00Z', storage_path: `${PROJECT}/${id}.webm`, withdrawn_at: status === 'withdrawn' ? '2026-11-29T01:00:00Z' : null });
  const state = {
    takes: [take(T_MINE, MEMBER, 'ready'), take(T_OTHER, OTHER, 'ready'), take(T_GONE, OTHER, 'withdrawn')],
    patches: [], audits: [],
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    const method = init.method || 'GET';
    const path = url.pathname.replace('/rest/v1/', '');
    const p = url.searchParams;
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.pathname.startsWith('/storage/v1/object/sign/')) return json({ signedURL: '/object/sign/x?token=t' });
    if (path === 'hq_station_bindings') {
      const ids = p.get('station_id') ? [p.get('station_id').replace('eq.', '')] : ['f4-recording-room', 'f4-listening-wall'];
      return json(ids.map((id) => ({ station_id: id, target_kind: 'creator_studio_project', target_id: PROJECT, enabled: true })));
    }
    if (path === 'creator_studio_projects') return json([{ id: PROJECT, title: 'Booth test project', synthetic: true, archived_at: null }]);
    if (path === 'creator_studio_project_members') {
      const u = (p.get('user_id') || '').replace('eq.', '');
      return json([MEMBER, OTHER, OWNER].includes(u) ? [{ role: u === OWNER ? 'owner' : 'participant', revoked_at: null }] : []);
    }
    if (path === 'creator_studio_takes' && method === 'GET') {
      let rows = state.takes;
      const id = p.get('id'); if (id) rows = rows.filter((t) => t.id === id.replace('eq.', ''));
      const st = p.get('status');
      if (st === 'eq.ready') rows = rows.filter((t) => t.status === 'ready');
      if (st === 'in.(ready,withdrawn)') rows = rows.filter((t) => t.status !== 'pending');
      return json(rows);
    }
    if (path === 'creator_studio_takes' && method === 'PATCH') {
      const body = JSON.parse(init.body);
      const id = p.get('id').replace('eq.', '');
      state.patches.push({ id, filter: p.get('status'), body });
      const t = state.takes.find((x) => x.id === id);
      if (t && ['in.(pending,ready)'].includes(p.get('status')) && t.status !== 'withdrawn') Object.assign(t, body);
      return json([]);
    }
    if (path === 'orgs') return json([{ id: '99999999-9999-4999-8999-999999999999' }]);
    if (path === 'control_audit') { state.audits.push(JSON.parse(init.body)); return json([{ id: state.audits.length }], 201); }
    return json([]);
  };
  return state;
}
const as = (id) => ({ authUser: async () => ({ id }), requireHouseOwner: async () => ({ id: OWNER }) });
const post = (path, body, options) => handleHq(new Request(`https://api.mccluster.org${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer x' }, body: JSON.stringify(body ?? {}) }), env, options);
const get = (path, options) => handleHq(new Request(`https://api.mccluster.org${path}`, { headers: { authorization: 'Bearer x' } }), env, options);

test('a signed-in caller always reads the current directory; a guest may be cached', async () => {
  fakeDb();
  const r = await get('/v1/hq/stations', as(MEMBER));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'private, no-store');
  assert.match(r.headers.get('vary') || '', /Authorization/i);
  const dir = await r.json();
  const wall = dir.floors.flatMap((f) => f.stations).find((s) => s.id === 'f4-listening-wall');
  assert.deepEqual([wall.status, wall.route], ['live', '/hq/station.html?id=f4-listening-wall']);
});

test('the booth lists ready takes and only the recorder sees their own withdrawn take', async () => {
  fakeDb();
  let view = (await (await get('/v1/hq/stations/f4-recording-room', as(MEMBER))).json()).view;
  assert.equal(view.mode, 'record');
  assert.ok(view.consent.sha256);
  assert.deepEqual(view.takes.map((t) => t.id).sort(), [T_MINE, T_OTHER].sort());
  assert.ok(view.takes.every((t) => t.created_by === undefined), 'no account ids of other members');
  view = (await (await get('/v1/hq/stations/f4-recording-room', as(OTHER))).json()).view;
  assert.deepEqual(view.takes.map((t) => [t.id, t.status]).sort(), [[T_MINE, 'ready'], [T_OTHER, 'ready'], [T_GONE, 'withdrawn']].sort());
});

test('only the recorder withdraws at the booth; it is final, audited, and never played again', async () => {
  const db = fakeDb();
  let r = await post(`/v1/hq/stations/f4-recording-room/takes/${T_OTHER}/withdraw`, {}, as(MEMBER));
  assert.equal(r.status, 403);
  r = await post(`/v1/hq/stations/f4-recording-room/takes/${T_MINE}/withdraw`, { reason: 'x' }, as(MEMBER));
  assert.equal(r.status, 400, 'a one-character reason is refused');
  r = await post(`/v1/hq/stations/f4-recording-room/takes/${T_MINE}/withdraw`, { reason: 'Changed my mind' }, as(MEMBER));
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.take.status, 'withdrawn');
  assert.equal(db.patches.length, 1);
  assert.equal(db.patches[0].filter, 'in.(pending,ready)', 'only a pending or ready take is changed');
  assert.deepEqual(Object.keys(db.patches[0].body).sort(), ['status', 'withdrawal_reason', 'withdrawn_at', 'withdrawn_by']);
  assert.equal(db.patches[0].body.withdrawn_by, MEMBER);
  assert.equal(db.audits.at(-1).event, 'hq.studio.take_withdrawn');
  assert.equal(db.audits.at(-1).detail.reason, 'given', 'the ledger records that a reason exists, not the reason');
  r = await post(`/v1/hq/stations/f4-recording-room/takes/${T_MINE}/withdraw`, {}, as(MEMBER));
  assert.equal((await r.json()).already, true, 'withdrawing twice is harmless');
  assert.equal(db.patches.length, 1);
  r = await post(`/v1/hq/stations/f4-recording-room/takes/${T_MINE}/play`, {}, as(MEMBER));
  assert.equal(r.status, 410);
  assert.equal((await r.json()).detail.state, 'withdrawn');
  r = await post(`/v1/hq/stations/f4-recording-room/takes/${T_GONE}/finalize`, {}, as(OTHER));
  assert.equal(r.status, 409);
});

test('the listening wall plays ready takes and refuses to record or withdraw', async () => {
  const db = fakeDb();
  const view = (await (await get('/v1/hq/stations/f4-listening-wall', as(OTHER))).json()).view;
  assert.equal(view.mode, 'listen');
  assert.equal(view.consent, null);
  assert.deepEqual(view.takes.map((t) => t.status), ['ready', 'ready'], 'never a withdrawn take, even the viewer\'s own');
  let r = await post(`/v1/hq/stations/f4-listening-wall/takes/${T_OTHER}/play`, {}, as(MEMBER));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).expires_in, 120);
  for (const action of ['', `/${T_OTHER}/withdraw`, `/${T_OTHER}/finalize`]) {
    r = await post(`/v1/hq/stations/f4-listening-wall/takes${action}`, { consent: {} }, as(OTHER));
    assert.equal(r.status, 409, action || 'create');
    assert.equal((await r.json()).detail.state, 'listen_only');
  }
  assert.equal(db.patches.length, 0);
  r = await get('/v1/hq/stations/f4-listening-wall', as('00000000-0000-4000-8000-0000000000c1'));
  assert.equal(r.status, 403, 'a stranger is refused at the wall too');
});

test('the owner withdraws a take only on request, with the request noted', async () => {
  const db = fakeDb();
  let r = await post(`/v1/hq/admin/projects/${PROJECT}/takes/${T_OTHER}/withdraw`, {}, as(OWNER));
  assert.equal(r.status, 400, 'a reason is required');
  r = await post(`/v1/hq/admin/projects/${PROJECT}/takes/${T_OTHER}/withdraw`, { reason: 'Asked in person' }, as(OWNER));
  assert.equal(r.status, 200);
  assert.equal(db.patches[0].body.withdrawn_by, OWNER);
  assert.equal(db.audits.at(-1).detail.by, 'owner_on_request');
  r = await post(`/v1/hq/admin/projects/${PROJECT}/takes/${T_OTHER}/withdraw`, { reason: 'Asked in person' }, { authUser: async () => ({ id: MEMBER }), requireHouseOwner: notOwner });
  assert.equal(r.status, 403);
});
