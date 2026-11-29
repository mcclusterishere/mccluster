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
      assert.ok(['creator_studio_project', 'hseep_exercise'].includes(s.wiring.kind), s.id);
      assert.ok(s.screen, `${s.id} is reachable from a 3D screen`);
    } else {
      assert.equal(s.wiring.state, 'not-wired');
      assert.equal(s.wiring.route, null);
    }
    assert.ok(s.wiring.note.length > 10, `${s.id} says why`);
  }
  assert.deepEqual(MAP.stations.filter((s) => s.wiring.state === 'wired').map((s) => s.id).sort(), ['f1-orientation', 'f4-recording-room', 'f5-source-review', 'f6-tabletop-briefing']);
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
