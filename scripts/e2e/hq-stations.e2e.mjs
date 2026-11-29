// Equity Uprise HQ stations, end to end on a phone viewport.
//
// Real pieces: the pending migration and the existing learning/cohort tables in a throwaway PostgreSQL 16 behind
// a real PostgREST (as the real API roles, RLS on), the real Worker handler (workers/mccluster/src/hq/stations.js),
// the real pages (/hq/index.html, /hq/station.html, /screens/building.html) in Chromium with a fake microphone.
// Test doubles: Supabase Auth's /auth/v1/user (verifies the same HS256 JWT PostgREST verifies) and Storage's
// signed-upload / list / signed-download endpoints (in memory). authUser and requireHouseOwner are copied from
// workers/mccluster/src/index.js unchanged in logic. No production URL, credential, database or deploy is touched:
// every request to a non-local host is aborted except the API host, which is answered in-process.
//
// Needs: PostgreSQL 16 reachable as PGHOST/PGPORT/PGUSER (trust auth), POSTGREST_BIN (PostgREST 12), Playwright's
// Chromium (or CHROMIUM_PATH), and THREE_DIR (an unpacked three@0.180.0 npm package) for the 3D viewer step.
// Usage:
//   PGHOST=127.0.0.1 PGPORT=5497 PGUSER=postgres POSTGREST_BIN=/path/postgrest THREE_DIR=/path/three/package \
//   HQ_E2E_OUT=/path/to/screens node scripts/e2e/hq-stations.e2e.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleHq } from '../../workers/mccluster/src/hq/stations.js';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.HQ_E2E_OUT || join(ROOT, '.hq-e2e');
mkdirSync(OUT, { recursive: true });
const DB = 'hq_stations_e2e';
const PG = { host: process.env.PGHOST || '127.0.0.1', port: process.env.PGPORT || '5497', user: process.env.PGUSER || 'postgres' };
const SECRET = randomBytes(32).toString('hex');
const results = [];
const check = (name, fn) => Promise.resolve().then(fn).then(() => { results.push({ name, ok: true }); console.log('ok   ', name); }, (e) => { results.push({ name, ok: false, error: e.message }); console.log('FAIL ', name, '\n     ', e.message); throw e; });

/* ---------- database ---------- */
execFileSync(join(ROOT, 'scripts/test-hq-stations-db.sh'), { env: { ...process.env, KEEP_DB: DB, PGHOST: PG.host, PGPORT: PG.port, PGUSER: PG.user }, stdio: 'inherit' });
const sql = (q) => execFileSync('psql', ['-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', DB, '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim();
/* the Floor 4 stations open the Creator Studio DAW, whose sessions and project files are the DAW's pending migration
   (applied on top, in the promotion order of supabase/pending/PROMOTION-ORDER.md; the free-lab file is independent of it) */
for (const f of ['supabase/tests/creator_studio_daw.stub.sql', 'supabase/pending/20261129180000_creator_studio_daw_v1.sql']) {
  execFileSync('psql', ['-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', DB, '-q', '-v', 'ON_ERROR_STOP=1', '-f', join(ROOT, f)], { stdio: 'inherit' });
}
const U = { owner: randomUUID(), a: randomUUID(), b: randomUUID(), c: randomUUID() };
const M = { a: randomUUID(), b: randomUUID(), c: randomUUID() };
const HOUSE = randomUUID(), COHORT = randomUUID();
sql(`
do $$ begin create role authenticator login noinherit; exception when duplicate_object then null; end $$;
grant anon, authenticated, service_role to authenticator;
insert into auth.users(id,email) values ('${U.owner}','owner@test.invalid'),('${U.a}','a@test.invalid'),('${U.b}','b@test.invalid'),('${U.c}','c@test.invalid');
insert into public.m_people(id) values ('${M.a}'),('${M.b}'),('${M.c}');
insert into public.m_auth_user_links(auth_user_id,m_uid) values ('${U.a}','${M.a}'),('${U.b}','${M.b}'),('${U.c}','${M.c}');
insert into public.orgs(id,slug,name) values ('${HOUSE}','mccluster','McCluster');
insert into public.org_members(org_id,profile_id,role) values ('${HOUSE}','${U.owner}','owner');
insert into public.action_campaigns(id) values ('hq-test-campaign') on conflict do nothing;
insert into public.action_cohorts(id,campaign_id,name,status) values ('${COHORT}','hq-test-campaign','Synthetic test cohort','active');
insert into public.action_cohort_members(cohort_id,m_uid) values ('${COHORT}','${M.a}'),('${COHORT}','${M.b}');
`);

/* ---------- PostgREST ---------- */
const jwt = (claims) => {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 7200, ...claims })).toString('base64url');
  return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
};
const verify = (token) => {
  const [h, p, s] = String(token || '').split('.');
  if (!h || !p || !s || createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
  return claims.exp > Date.now() / 1000 ? claims : null;
};
const SERVICE = jwt({ role: 'service_role' });
const TOKENS = Object.fromEntries(Object.entries(U).map(([k, id]) => [k, jwt({ role: 'authenticated', sub: id, email: `${k}@test.invalid` })]));
const restPort = 3990;
const conf = join(OUT, 'postgrest.conf');
writeFileSync(conf, `db-uri = "postgres://authenticator@${PG.host}:${PG.port}/${DB}"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\nserver-host = "127.0.0.1"\nserver-port = ${restPort}\n`);
const rest = spawn(process.env.POSTGREST_BIN || 'postgrest', [conf], { stdio: ['ignore', 'pipe', 'pipe'] });
let restLog = ''; rest.stdout.on('data', (b) => { restLog += b; }); rest.stderr.on('data', (b) => { restLog += b; });
for (let i = 0; i < 100; i++) { try { const r = await fetch(`http://127.0.0.1:${restPort}/`); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }

/* ---------- Supabase double: auth user + storage, rest proxied to PostgREST ---------- */
const objects = new Map(); const uploadTokens = new Map(); const readTokens = new Map();
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
const supa = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
  const send = (status, data, headers = {}) => { res.writeHead(status, { ...cors, ...headers }); res.end(data); };
  const json = (status, obj) => send(status, JSON.stringify(obj), { 'content-type': 'application/json' });
  if (req.method === 'OPTIONS') return send(204, '');
  if (u.pathname === '/auth/v1/user') {
    const c = verify((req.headers.authorization || '').replace(/^Bearer /i, ''));
    return c?.sub ? json(200, { id: c.sub, email: c.email }) : json(401, { msg: 'invalid JWT' });
  }
  const serviceOk = verify((req.headers.authorization || '').replace(/^Bearer /i, ''))?.role === 'service_role';
  let m;
  if ((m = /^\/storage\/v1\/object\/upload\/sign\/([^/]+)\/(.+)$/.exec(u.pathname))) {
    const key = `${m[1]}/${m[2]}`;
    if (req.method === 'POST') { if (!serviceOk) return json(403, {}); const t = randomUUID(); uploadTokens.set(t, key); return json(200, { url: `/object/upload/sign/${key}?token=${t}` }); }
    if (req.method === 'PUT') {
      if (uploadTokens.get(u.searchParams.get('token')) !== key) return json(403, { error: 'bad token' });
      uploadTokens.delete(u.searchParams.get('token'));
      objects.set(key, { bytes: body, type: req.headers['content-type'] || 'application/octet-stream' });
      return json(200, { Key: key });
    }
  }
  if ((m = /^\/storage\/v1\/object\/list\/([^/]+)$/.exec(u.pathname)) && req.method === 'POST') {
    if (!serviceOk) return json(403, {});
    const { prefix, search } = JSON.parse(body.toString() || '{}');
    const key = `${m[1]}/${prefix}/${search}`;
    return json(200, objects.has(key) ? [{ name: search, metadata: { size: objects.get(key).bytes.length } }] : []);
  }
  if ((m = /^\/storage\/v1\/object\/sign\/([^/]+)\/(.+)$/.exec(u.pathname))) {
    const key = `${m[1]}/${m[2]}`;
    if (req.method === 'POST') { if (!serviceOk || !objects.has(key)) return json(404, {}); const t = randomUUID(); readTokens.set(t, key); return json(200, { signedURL: `/object/sign/${key}?token=${t}` }); }
    if (req.method === 'GET') {
      if (readTokens.get(u.searchParams.get('token')) !== key) return json(403, { error: 'bad token' });
      const o = objects.get(key); return send(200, o.bytes, { 'content-type': o.type.split(';')[0] });
    }
  }
  if (u.pathname.startsWith('/rest/v1/')) {
    const headers = { ...req.headers }; delete headers.host; delete headers['content-length'];
    const r = await fetch(`http://127.0.0.1:${restPort}${u.pathname.slice(8)}${u.search}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
    const out = Buffer.from(await r.arrayBuffer());
    return send(r.status, out, { 'content-type': r.headers.get('content-type') || 'application/json', ...(r.headers.get('content-range') ? { 'content-range': r.headers.get('content-range') } : {}) });
  }
  json(404, { error: 'not in double' });
});
await new Promise((r) => supa.listen(3991, '127.0.0.1', r));
const env = { SUPABASE_URL: 'http://127.0.0.1:3991', SUPABASE_SERVICE_ROLE_KEY: SERVICE };

/* authUser / requireHouseOwner: the logic of workers/mccluster/src/index.js */
const sbH = { apikey: SERVICE, authorization: `Bearer ${SERVICE}` };
async function authUser(req, e) {
  const authorization = req.headers.get('authorization') || '';
  if (!authorization.toLowerCase().startsWith('bearer ')) return null;
  const res = await fetch(`${e.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: e.SUPABASE_SERVICE_ROLE_KEY, authorization } });
  return res.ok ? res.json() : null;
}
async function requireHouseOwner(req, e) {
  const user = await authUser(req, e);
  if (!user) throw Object.assign(new Error('Authentication required'), { status: 401 });
  const orgs = await (await fetch(`${e.SUPABASE_URL}/rest/v1/orgs?slug=eq.mccluster&select=id&limit=1`, { headers: sbH })).json();
  const houseId = orgs?.[0]?.id;
  if (!houseId) throw Object.assign(new Error('McCluster house organization is not configured'), { status: 503 });
  const rows = await (await fetch(`${e.SUPABASE_URL}/rest/v1/org_members?org_id=eq.${houseId}&profile_id=eq.${user.id}&role=eq.owner&select=org_id&limit=1`, { headers: sbH })).json();
  if (!rows?.length) throw Object.assign(new Error('McCluster house owner access required'), { status: 403 });
  return user;
}
const options = { authUser, requireHouseOwner };
async function call(method, path, who, body) {
  const headers = { 'content-type': 'application/json', origin: 'http://127.0.0.1:4173' };
  if (who) headers.authorization = `Bearer ${TOKENS[who]}`;
  const res = await handleHq(new Request(`https://api.mccluster.org${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, options);
  return { status: res.status, data: await res.json() };
}

/* ---------- static site + the 3D viewer's published preview assets ---------- */
const PREVIEW_DIRS = ['docs/design/equity-uprise-building/production', 'docs/design/equity-uprise-building/production/generated', 'docs/design/equity-uprise-building/production/electronics/generated', 'docs/design/equity-uprise-building/production/electronics', 'docs/design/equity-uprise-building/production/asset-registry/generated', 'docs/design/equity-uprise-building/production/floor-01', 'docs/design/equity-uprise-building/production/facade', 'docs/design/equity-uprise-development'];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const site = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let file = null;
  if (u.pathname.startsWith('/equity-uprise-preview/')) {
    const rel = decodeURIComponent(u.pathname.slice('/equity-uprise-preview/'.length));
    const name = rel.split('/').pop();
    for (const d of PREVIEW_DIRS) { for (const cand of [join(ROOT, d, rel), join(ROOT, d, name)]) if (existsSync(cand) && statSync(cand).isFile()) { file = cand; break; } if (file) break; }
  } else {
    const p = join(ROOT, decodeURIComponent(u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname));
    if (p.startsWith(ROOT) && existsSync(p) && statSync(p).isFile()) file = p;
  }
  if (!file) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(readFileSync(file));
});
await new Promise((r) => site.listen(4173, '127.0.0.1', r));
const SITE = 'http://127.0.0.1:4173';

/* ---------- browser ---------- */
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const pageErrors = [];
async function device(who, { profile = null, width = 390, height = 844 } = {}) {
  const opts = profile ? { ...devices[profile] } : { viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 700, hasTouch: width < 700 };
  const context = await browser.newContext({ ...opts, permissions: ['microphone'] });
  if (who) {
    const token = TOKENS[who];
    await context.addInitScript(([t, id]) => { try { localStorage.setItem('mccdb_session', JSON.stringify({ access_token: t, refresh_token: 'local-test-refresh', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 7000, user: { id } })); } catch (e) {} }, [token, U[who]]);
  }
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (route) => {
    const req = route.request(); const u = new URL(req.url());
    if (u.origin === 'https://api.mccluster.org') {
      if (u.pathname === '/v1/status') {
        try { await requireHouseOwner(new Request(req.url(), { headers: req.headers() }), env); return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': SITE, 'access-control-allow-credentials': 'true' }, body: '{"ok":true}' }); }
        catch (e) { return route.fulfill({ status: e.status || 403, contentType: 'application/json', headers: { 'access-control-allow-origin': SITE }, body: '{"error":"no"}' }); }
      }
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': SITE, 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' } });
      if (!u.pathname.startsWith('/v1/hq')) return route.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': SITE }, body: '{"error":"not in this test"}' });
      const headers = { ...req.headers(), origin: SITE };
      const r = await handleHq(new Request(req.url(), { method: req.method(), headers, body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env, options);
      return route.fulfill({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()) });
    }
    if (u.hostname === 'cdn.jsdelivr.net' && process.env.THREE_DIR) {
      const m = /\/npm\/three@0\.180\.0\/(.+)$/.exec(u.pathname);
      const f = m && join(process.env.THREE_DIR, m[1]);
      if (f && existsSync(f)) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(f) });
    }
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${who || 'guest'}: ${e.message}`));
  return { context, page };
}
const shot = (page, name) => page.screenshot({ path: join(OUT, name), fullPage: false });
async function noSideScroll(page, label) {
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  assert.equal(m.s, m.c, `${label}: scrollWidth ${m.s} != clientWidth ${m.c}`);
}
const station = (id, extra = '') => `${SITE}/hq/station.html?id=${id}${extra}`;

let projectId, exerciseId, takeId;
try {
  /* ---- the directory before anything is bound: wired stations gated, the rest not wired ---- */
  await check('directory: wired stations are gated until bound; others not wired', async () => {
    const r = await call('GET', '/v1/hq/stations');
    assert.equal(r.status, 200);
    const all = r.data.floors.flatMap((f) => f.stations);
    assert.equal(all.length, 19);
    for (const id of ['f4-recording-room', 'f4-listening-wall', 'f1-orientation', 'f5-source-review', 'f6-tabletop-briefing']) assert.deepEqual([all.find((s) => s.id === id).status, all.find((s) => s.id === id).reason], ['gated', 'not_bound'], id);
    assert.equal(all.filter((s) => s.status === 'not_wired').length, 8);
  });

  /* ---- owner controls (house owner only) ---- */
  await check('owner controls refuse non-owners', async () => {
    assert.equal((await call('GET', '/v1/hq/admin/state', null)).status, 401);
    assert.equal((await call('GET', '/v1/hq/admin/state', 'a')).status, 403);
    assert.equal((await call('POST', '/v1/hq/admin/projects', 'a', { title: 'Sneaky' })).status, 403);
  });
  await check('owner creates the private project, grants A and B, binds the booth', async () => {
    const p = await call('POST', '/v1/hq/admin/projects', 'owner', { title: 'Booth test project', synthetic: true });
    assert.equal(p.status, 200, JSON.stringify(p.data)); projectId = p.data.project.id;
    for (const who of ['a', 'b']) assert.equal((await call('POST', `/v1/hq/admin/projects/${projectId}/members`, 'owner', { user_id: U[who] })).status, 200);
    const b = await call('POST', '/v1/hq/admin/stations/f4-recording-room/binding', 'owner', { target_id: projectId, enabled: true });
    assert.equal(b.status, 200, JSON.stringify(b.data));
    assert.equal(b.data.audit.recorded, true);
  });

  /* ---- scroll view on a phone ---- */
  const A1 = await device('a');
  await check('scroll view at 390px: floors, sticky elevator, statuses, no sideways scroll', async () => {
    await A1.page.goto(`${SITE}/hq/index.html`);
    await A1.page.locator('[data-station-card="f4-recording-room"][data-status="live"]').waitFor();
    assert.equal(await A1.page.locator('[data-station-card][data-status="not_wired"] a').count(), 0, 'a not-wired station must not offer a launch');
    await noSideScroll(A1.page, 'scroll view');
    await shot(A1.page, '01-scroll-view-top.png');
    await A1.page.locator('[data-elev="F4"]').click();
    await A1.page.waitForTimeout(400);
    await shot(A1.page, '02-scroll-view-f4.png');
    const href = await A1.page.locator('[data-station-card="f4-recording-room"] a').getAttribute('href');
    assert.equal(href, './station.html?id=f4-recording-room');
  });

  /* ---- record a consented take on device 1 ---- */
  await check('assigned participant opens the booth, consents, records and saves a take', async () => {
    await A1.page.locator('[data-station-card="f4-recording-room"] a').click();
    await A1.page.waitForURL('**/hq/station.html?id=f4-recording-room');
    /* the booth opens the Creator Studio DAW's record view over the bound project (js/creator-daw/daw.mjs) */
    await A1.page.locator('[data-daw-view="record"]').waitFor();
    assert.equal(await A1.page.locator('[data-act="record"]').isDisabled(), true, 'recording is off until consent');
    await noSideScroll(A1.page, 'booth');
    await shot(A1.page, '03-booth-consent.png');
    await A1.page.locator('[data-consent]').check();
    await A1.page.locator('[data-act="record"]').click();
    await A1.page.locator('[data-act="stoprec"]').waitFor({ timeout: 15000 });
    await A1.page.waitForTimeout(2200);
    await A1.page.locator('[data-act="stoprec"]').click();
    await A1.page.locator('[data-take-preview]').waitFor();
    await A1.page.locator('[data-act="keep"]').click();
    await A1.page.waitForFunction(() => /Vocal take 1 saved/.test(document.querySelector('[data-daw-status]').textContent), null, { timeout: 15000 });
    await A1.page.locator('[data-act="save"]').click();
    await A1.page.waitForFunction(() => /Saved as version 1/.test(document.querySelector('[data-daw-status]').textContent), null, { timeout: 15000 });
    await A1.page.locator('[data-takes] li[data-take]').first().waitFor();
    takeId = await A1.page.locator('[data-takes] li[data-take]').first().getAttribute('data-take');
    await A1.page.locator('[data-takes]').scrollIntoViewIfNeeded();
    await shot(A1.page, '04-booth-saved.png');
    const row = sql(`select status, consent_version, length(consent_statement_sha256), content_type, byte_size > 0 from public.creator_studio_takes where id='${takeId}'`);
    assert.equal(row, 'ready|hq-booth-test-take-v1|64|audio/webm|t');
    assert.ok([...objects.keys()].some((k) => k.endsWith(`${takeId}.webm`)), 'the take file is in the private bucket');
  });

  await check('the scroll view and the booth show where the station stands in HQ Interior v2', async () => {
    const loaded = (page, sel) => page.locator(sel).evaluate((img) => (img.complete ? Promise.resolve() : new Promise((r) => img.addEventListener('load', r, { once: true }))).then(() => img.naturalWidth));
    assert.equal(await loaded(A1.page, '[data-place] img'), 960, 'the booth picture loads');
    assert.match(await A1.page.locator('[data-place] figcaption').innerText(), /4\.4 Vocal rig.*not a live view/);
    const S = await device('a');
    await S.page.goto(`${SITE}/hq/index.html#floor-F4`);
    await S.page.locator('[data-station-card="f4-recording-room"] .hq-anchor').waitFor();
    assert.match(await S.page.locator('[data-station-card="f4-recording-room"] .hq-anchor').innerText(), /^4\.4\s+Vocal rig/);
    const floorImg = S.page.locator('#floor-F4 .hq-floor-fig img');
    await floorImg.scrollIntoViewIfNeeded();
    assert.equal(await loaded(S.page, '#floor-F4 .hq-floor-fig img'), 960, 'the F4 floor picture loads');
    assert.equal(await S.page.locator('#floor-B1 .hq-floor-fig').count(), 0, 'B1 is not in the v2 set, so it shows no picture');
    await noSideScroll(S.page, 'scroll view with pictures');
    await S.page.locator('#floor-F4').scrollIntoViewIfNeeded();
    await shot(S.page, '02b-scroll-view-f4-interior.png');
    await S.context.close();
  });

  await check('a take without consent is refused by the server', async () => {
    const r = await call('POST', '/v1/hq/stations/f4-recording-room/takes', 'a', { content_type: 'audio/webm', byte_size: 100, consent: { accepted: false } });
    assert.equal(r.status, 400); assert.equal(r.data.detail.state, 'consent_required');
  });

  /* ---- reopen on a second device ---- */
  const A2 = await device('a', { profile: 'Pixel 7' });
  await check('the same participant reopens and plays the take on a second device', async () => {
    await A2.page.goto(station('f4-recording-room'));
    await A2.page.locator(`[data-take="${takeId}"]`).waitFor();
    /* the DAW's archive plays an original take through a fresh signed link */
    await A2.page.locator('[data-view="archive"]').click();
    await A2.page.locator(`[data-play-take="${takeId}"]`).click();
    await A2.page.waitForFunction(() => (document.querySelector('[data-archive-audio]').getAttribute('src') || '').startsWith('http'));
    const src = await A2.page.locator('[data-archive-audio]').getAttribute('src');
    const bytes = await A2.page.evaluate(async (u) => (await (await fetch(u)).arrayBuffer()).byteLength, src);
    assert.ok(bytes > 0, 'the signed link serves the take');
    await A2.page.waitForFunction(() => document.querySelector('[data-archive-audio]').currentTime > 0, null, { timeout: 5000 });
    await shot(A2.page, '05-booth-second-device.png');
    await A2.page.locator('[data-view="record"]').click();
  });
  await check('a second authorized member (B) sees and plays the same take', async () => {
    const r = await call('GET', '/v1/hq/stations/f4-recording-room', 'b');
    assert.equal(r.status, 200); assert.ok(r.data.view.takes.some((t) => t.id === takeId && t.mine === false));
    assert.equal((await call('POST', `/v1/hq/stations/f4-recording-room/takes/${takeId}/play`, 'b', {})).status, 200);
  });

  await check('listening wall: a member plays privately at 390px; recording and withdrawal are refused', async () => {
    const binding = await call('POST', '/v1/hq/admin/stations/f4-listening-wall/binding', 'owner', { target_id: projectId, enabled: true });
    assert.equal(binding.status, 200, JSON.stringify(binding.data));
    const wall = await device('b');
    try {
      await wall.page.goto(station('f4-listening-wall'));
      /* the wall opens the DAW's review view; it shows no recorder and no withdrawal control */
      await wall.page.locator('[data-daw-view="review"]').waitFor();
      assert.equal(await wall.page.locator('[data-act="record"], [data-withdraw-ask]').count(), 0);
      /* owner decision 2026-11-29: the wall's DAW is locked to review; there is no Record tab to switch to */
      assert.equal(await wall.page.locator('.daw-tabs').getAttribute('data-locked-views'), 'review');
      assert.equal(await wall.page.locator('[data-view="record"], [data-view="mixer"]').count(), 0);
      /* private playback of the saved arrangement: the take is decoded from a signed link and the meters move */
      await wall.page.locator('[data-act="play"]').click();
      await wall.page.waitForFunction((id) => window.MCC_STUDIO_DAW.engine.playing && window.MCC_STUDIO_DAW.buffers.has(`take:${id}`), takeId, { timeout: 15000 });
      const heard = await wall.page.evaluate(async () => { let m = 0; for (let i = 0; i < 30; i++) { m = Math.max(m, window.MCC_STUDIO_DAW.engine.level('master')); await new Promise((r) => setTimeout(r, 50)); } return m; });
      assert.ok(heard > 0, `the take plays on the wall (master level ${heard})`);
      await wall.page.locator('[data-act="stop"]').click();
      await noSideScroll(wall.page, 'listening wall');
      await shot(wall.page, '05b-listening-wall.png');
      for (const suffix of ['', `/${takeId}/finalize`, `/${takeId}/withdraw`]) {
        const r = await call('POST', `/v1/hq/stations/f4-listening-wall/takes${suffix}`, 'b', {});
        assert.equal(r.status, 409); assert.equal(r.data.detail.state, 'listen_only');
      }
      for (const [who, status] of [[null, 401], ['c', 403]]) {
        assert.equal((await call('GET', '/v1/hq/stations/f4-listening-wall', who)).status, status);
        assert.equal((await call('POST', `/v1/hq/stations/f4-listening-wall/takes/${takeId}/play`, who, {})).status, status);
      }
    } finally { await wall.context.close(); }
  });

  await check('recorder withdraws with confirmation; new playback is refused and other members lose the take', async () => {
    const panel = A2.page.locator(`[data-withdraw-panel="${takeId}"]`);
    await panel.waitFor({ state: 'hidden' });
    await A2.page.locator(`[data-withdraw-ask="${takeId}"]`).click();
    await panel.waitFor({ state: 'visible' });
    assert.equal(await A2.page.locator(`[data-withdraw-ask="${takeId}"]`).getAttribute('aria-expanded'), 'true');
    await A2.page.locator(`[data-withdraw-cancel="${takeId}"]`).click();
    await panel.waitFor({ state: 'hidden' });
    assert.equal(sql(`select status from public.creator_studio_takes where id='${takeId}'`), 'ready');
    await A2.page.locator(`[data-withdraw-ask="${takeId}"]`).click();
    await panel.locator('[data-withdraw-reason]').fill('Synthetic rehearsal withdrawal');
    await A2.page.locator(`[data-withdraw="${takeId}"]`).click();
    await A2.page.locator(`[data-take="${takeId}"][data-status="withdrawn"]`).waitFor();
    assert.equal(await A2.page.evaluate((id) => window.MCC_STUDIO_DAW.buffers.has(`take:${id}`), takeId), false, 'the decoded take is gone from this device');
    assert.equal(await A2.page.locator('[data-archive-audio][src]').count(), 0, 'no player keeps its link');
    assert.equal(await A2.page.evaluate(() => document.activeElement.matches('[data-takes-heading]')), true);
    await noSideScroll(A2.page, 'withdrawn take');
    await shot(A2.page, '05c-consent-withdrawn.png');
    for (const id of ['f4-recording-room', 'f4-listening-wall']) {
      const r = await call('GET', `/v1/hq/stations/${id}`, 'b');
      assert.equal(r.status, 200); assert.ok(!r.data.view.takes.some((t) => t.id === takeId));
      assert.equal((await call('POST', `/v1/hq/stations/${id}/takes/${takeId}/play`, 'b', {})).status, 410);
    }
    await A1.page.reload();
    await A1.page.locator(`[data-take="${takeId}"][data-status="withdrawn"]`).waitFor();
    assert.equal(sql(`select status||'|'||(withdrawn_by=created_by)||'|'||consent_version from public.creator_studio_takes where id='${takeId}'`), 'withdrawn|true|hq-booth-test-take-v1');
    assert.ok([...objects.keys()].some((k) => k.endsWith(`${takeId}.webm`)), 'withdrawal retains the private object pending an owner retention rule');
    // Previously issued signed URLs may remain usable until their two-minute expiry. This proves refusal of
    // new playback requests, not immediate invalidation of already delivered bytes or storage URLs.
  });

  /* ---- denials ---- */
  await check('unassigned account: page and API refuse; no take data in the answer', async () => {
    const r = await call('GET', '/v1/hq/stations/f4-recording-room', 'c');
    assert.equal(r.status, 403); assert.equal(r.data.detail.reason, 'not_assigned'); assert.ok(!JSON.stringify(r.data).includes(takeId));
    assert.equal((await call('POST', `/v1/hq/stations/f4-recording-room/takes/${takeId}/play`, 'c', {})).status, 403);
    assert.equal((await call('POST', '/v1/hq/stations/f4-recording-room/takes', 'c', { content_type: 'audio/webm', byte_size: 1, consent: {} })).status, 403);
    const C = await device('c');
    await C.page.goto(station('f4-recording-room'));
    await C.page.locator('[data-state="denied"][data-reason="not_assigned"]').waitFor();
    assert.equal(await C.page.locator('[data-takes]').count(), 0);
    await shot(C.page, '06-booth-unassigned.png');
    await C.context.close();
  });
  await check('signed out: page asks to sign in; API answers 401', async () => {
    const r = await call('GET', '/v1/hq/stations/f4-recording-room', null);
    assert.equal(r.status, 401);
    assert.equal((await call('POST', `/v1/hq/stations/f4-recording-room/takes/${takeId}/play`, null, {})).status, 401);
    const G = await device(null);
    await G.page.goto(station('f4-recording-room'));
    await G.page.locator('[data-state="signed_out"]').waitFor();
    await shot(G.page, '07-booth-signed-out.png');
    await G.context.close();
  });

  /* ---- 3D entrance: the building viewer opens the same route with the same station id ---- */
  await check('3D building: the F4 recording monitor opens the same station route, and Back returns', async () => {
    const O = await device('owner');
    await O.page.goto(`${SITE}/screens/building.html`);
    await O.page.waitForFunction(() => document.documentElement.dataset.ownerAccess === 'open', null, { timeout: 30000 });
    await O.page.locator('[data-fl="F4"]').waitFor({ timeout: 60000 });
    await O.page.locator('[data-boot]').waitFor({ state: 'hidden', timeout: 90000 }).catch(() => {});
    await O.page.locator('[data-fl="F4"]').click();
    await O.page.locator('[data-list]').click();
    await O.page.locator('[data-pick="SCR-F4-RECORDING-MONITOR-01"]').click();
    await O.page.locator('[data-station-note]').waitFor();
    await shot(O.page, '08-3d-building-booth-sheet.png');
    await O.page.locator('[data-open="SCR-F4-RECORDING-MONITOR-01"]').click();
    await O.page.waitForURL(/\/hq\/station\.html\?id=f4-recording-room&return=/);
    const u = new URL(O.page.url());
    assert.equal(u.pathname, '/hq/station.html'); assert.equal(u.searchParams.get('id'), 'f4-recording-room');
    await O.page.locator('[data-daw-view="record"]').waitFor();
    assert.match(await O.page.locator('[data-back]').textContent(), /Back to the building/);
    await shot(O.page, '09-booth-opened-from-3d.png');
    await O.page.locator('[data-back]').click();
    await O.page.waitForURL(/\/screens\/building\.html/);
    await O.context.close();
  });

  /* ---- revoke through the owner controls, then fail closed everywhere ---- */
  await check('owner revokes A in the owner controls; A is refused on both devices and by the API', async () => {
    const O = await device('owner', { width: 390 });
    await O.page.goto(`${SITE}/hq/index.html`);
    await O.page.locator('[data-owner]:not([hidden])').waitFor();
    await O.page.locator('[data-owner] > summary').click();
    await O.page.locator(`[data-revoke="${projectId}|${U.a}"]`).click();
    await O.page.locator('[data-owner-status].ok').waitFor();
    await O.context.close();
    assert.notEqual(sql(`select revoked_at is not null from public.creator_studio_project_members where user_id='${U.a}'`), 'f');
    const r = await call('GET', '/v1/hq/stations/f4-recording-room', 'a');
    assert.equal(r.status, 403); assert.equal(r.data.detail.reason, 'revoked');
    assert.equal((await call('POST', `/v1/hq/stations/f4-recording-room/takes/${takeId}/play`, 'a', {})).status, 403);
    assert.equal((await call('GET', '/v1/hq/stations/f4-listening-wall', 'a')).status, 403);
    assert.equal((await call('POST', `/v1/hq/stations/f4-listening-wall/takes/${takeId}/play`, 'a', {})).status, 403);
    await A1.page.reload();
    await A1.page.locator('[data-state="denied"][data-reason="revoked"]').waitFor();
    await shot(A1.page, '10-booth-revoked.png');
    await A2.page.reload();
    await A2.page.locator('[data-state="denied"][data-reason="revoked"]').waitFor();
    assert.equal((await call('GET', '/v1/hq/stations/f4-recording-room', 'b')).status, 200, 'B keeps access');
  });
  await check('owner can switch the booth off: the station turns gated for everyone', async () => {
    assert.equal((await call('POST', '/v1/hq/admin/stations/f4-recording-room/binding', 'owner', { target_id: projectId, enabled: false })).status, 200);
    const r = await call('GET', '/v1/hq/stations/f4-recording-room', 'b');
    assert.equal(r.status, 409); assert.equal(r.data.detail.reason, 'disabled');
    assert.equal((await call('POST', '/v1/hq/admin/stations/f4-recording-room/binding', 'owner', { target_id: projectId, enabled: true })).status, 200);
  });

  /* ---- synthetic cohort exercise: F1 -> F5 -> F6 ---- */
  await check('owner creates the synthetic exercise for the cohort and binds F1, F5, F6', async () => {
    assert.equal((await call('POST', '/v1/hq/admin/exercises', 'owner', { cohort_id: COHORT })).status, 400, 'synthetic acknowledgement is required');
    const e = await call('POST', '/v1/hq/admin/exercises', 'owner', { cohort_id: COHORT, synthetic_ack: true });
    assert.equal(e.status, 200, JSON.stringify(e.data)); exerciseId = e.data.exercise.id;
    assert.match(e.data.exercise.title, /^\[SYNTHETIC\] /);
    for (const id of ['f1-orientation', 'f5-source-review', 'f6-tabletop-briefing']) {
      const b = await call('POST', `/v1/hq/admin/stations/${id}/binding`, 'owner', { target_id: exerciseId, cohort_id: COHORT, synthetic_ack: true, enabled: true });
      assert.equal(b.status, 200, JSON.stringify(b.data));
    }
  });
  const X = await device('b');
  await check('F1: a cohort seat checks in (synthetic acknowledgement required)', async () => {
    await X.page.goto(station('f1-orientation'));
    await X.page.locator('[data-view="exercise"][data-step="checkin"][data-role="participant"]').waitFor();
    await X.page.locator('[data-synthetic]').waitFor();
    await X.page.locator('[data-checkin]').click();
    await X.page.locator('[data-ex-status].err').waitFor();
    await X.page.locator('[data-ack]').check();
    await X.page.locator('[data-checkin]').click();
    await X.page.getByText('You are checked in').waitFor();
    await noSideScroll(X.page, 'F1');
    await shot(X.page, '11-f1-checkin.png');
  });
  await check('F1: an account without a cohort seat is refused', async () => {
    const r = await call('GET', '/v1/hq/stations/f1-orientation', 'c');
    assert.equal(r.status, 403); assert.equal(r.data.detail.reason, 'not_assigned');
    const C = await device('c');
    await C.page.goto(station('f1-orientation'));
    await C.page.locator('[data-state="denied"]').waitFor();
    await shot(C.page, '12-f1-no-seat.png');
    await C.context.close();
  });
  await check('F5: the participant submits a synthetic evidence packet onto the hash-chained session', async () => {
    await X.page.goto(station('f5-source-review'));
    await X.page.locator('[data-step="evidence"][data-role="participant"]').waitFor();
    await X.page.locator('[data-s1]').fill('Fictional county alert feed');
    await X.page.locator('[data-s1s]').fill('Warning issued, shelter now');
    await X.page.locator('[data-s2]').fill('Fictional neighbourhood chat');
    await X.page.locator('[data-s2s]').fill('Storm already passed');
    await X.page.locator('[data-unc]').fill('The chat has no time stamp and no named source.');
    await X.page.locator('[data-con]').fill('Follow the official alert and shelter until the all-clear.');
    await X.page.locator('[data-ack]').check();
    await X.page.locator('[data-submit-evidence]').click();
    await X.page.getByText('awaiting review').waitFor();
    await shot(X.page, '13-f5-evidence-participant.png');
    const chain = sql(`select count(*) filter (where e.prev_hash is not null), count(*) from public.learning_evidence_events e join public.learning_lab_sessions s on s.id=e.session_id where s.exercise_id='${exerciseId}'`);
    assert.equal(chain, '1|2', 'start + packet, the packet chained to the start');
  });
  const F = await device('owner');
  await check('F5: the facilitator reviews the packet (HSEEP rating, recorded in the learning record)', async () => {
    assert.equal((await call('POST', '/v1/hq/stations/f5-source-review/review', 'b', { session_id: randomUUID(), seq: 2, rating: 'P' })).status, 403, 'participants cannot review');
    await F.page.goto(station('f5-source-review'));
    await F.page.locator('[data-step="evidence"][data-role="facilitator"]').waitFor();
    const li = F.page.locator('[data-packet]').first();
    await li.locator('[data-rating]').selectOption('S');
    await li.locator('[data-otype]').selectOption('strength');
    await li.locator('[data-obs]').fill('Named the official source and the missing time stamp.');
    await li.locator('[data-review]').click();
    await F.page.getByText('reviewed', { exact: true }).first().waitFor();
    await F.page.locator('[data-packet]').first().evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await shot(F.page, '14-f5-review-facilitator.png');
    assert.equal(sql(`select count(*) from public.learning_hseep_evaluations where exercise_id='${exerciseId}' and source='human'`), '1');
  });
  await check('F6: the facilitator drafts, then finalizes the AAR; the participant reads it', async () => {
    assert.equal((await call('POST', '/v1/hq/stations/f6-tabletop-briefing/debrief', 'b', { synthetic_ack: true })).status, 403, 'participants cannot debrief');
    await F.page.goto(station('f6-tabletop-briefing'));
    await F.page.locator('[data-step="debrief"][data-role="facilitator"]').waitFor();
    await F.page.locator('[data-hot]').fill('Players trusted the official alert quickly; one asked about visitors.');
    await F.page.locator('[data-sum]').fill('Synthetic tabletop: the cohort chose shelter over evacuation and kept a headcount.');
    await F.page.locator('[data-str]').fill('Official source confirmed first');
    await F.page.locator('[data-afi]').fill('Assign a visitor sweep owner');
    await F.page.locator('[data-ack]').check();
    await F.page.locator('[data-debrief="draft"]').click();
    await F.page.locator('[data-ex-status].ok').waitFor();
    await F.page.locator('[data-ack]').check();
    await F.page.locator('[data-debrief="final"]').click();
    await F.page.locator('[data-aar="final"]').waitFor();
    await shot(F.page, '15-f6-debrief-final-facilitator.png');
    assert.equal(sql(`select e.status||'|'||a.status from public.learning_hseep_exercises e join public.learning_hseep_aar a on a.exercise_id=e.id where e.id='${exerciseId}'`), 'aar_final|final');
    await X.page.goto(station('f6-tabletop-briefing'));
    await X.page.locator('[data-aar="final"]').waitFor();
    await shot(X.page, '16-f6-final-participant.png');
  });

  /* ---- audit, not-wired, owner panel, desktop ---- */
  await check('every HQ write is in control_audit under the house org', async () => {
    const events = sql(`select string_agg(distinct event, ',' order by event) from public.control_audit where org_id='${HOUSE}' and capability='hq.stations'`).split(',');
    for (const e of ['hq.studio.project_created', 'hq.studio.member_granted', 'hq.station.bound', 'hq.studio.take_consented', 'hq.studio.take_saved', 'hq.studio.take_withdrawn', 'hq.studio.member_revoked', 'hq.station.disabled', 'hq.exercise.created', 'hq.exercise.checked_in', 'hq.exercise.evidence_submitted', 'hq.exercise.evidence_reviewed', 'hq.exercise.debrief_drafted', 'hq.exercise.debrief_finalized']) assert.ok(events.includes(e), `missing ${e}`);
    await F.page.goto(`${SITE}/hq/index.html`);
    await F.page.locator('[data-owner]:not([hidden])').waitFor();
    await F.page.locator('[data-owner] > summary').click();
    await F.page.locator('[data-audit] li b').first().waitFor();
    await F.page.locator('[data-audit]').scrollIntoViewIfNeeded();
    await shot(F.page, '17-owner-controls-audit.png');
  });
  await check('a not-wired station shows a directory card, never a lab', async () => {
    assert.equal((await call('GET', '/v1/hq/stations/f2-issue-desk', 'a')).status, 409);
    await X.page.goto(station('f2-issue-desk'));
    await X.page.locator('[data-state="not_wired"]').waitFor();
    await shot(X.page, '18-not-wired-station.png');
  });
  await check('desktop width adds room without hiding anything', async () => {
    const D = await device('b', { width: 1280, height: 860 });
    await D.page.goto(`${SITE}/hq/index.html`);
    await D.page.locator('[data-station-card="f4-recording-room"]').waitFor();
    await noSideScroll(D.page, 'desktop scroll view');
    await D.page.screenshot({ path: join(OUT, '19-scroll-view-desktop.png') });
    await D.context.close();
  });
  await check('no uncaught page errors', async () => {
    const relevant = pageErrors.filter((e) => !/WebGL|THREE\./.test(e));
    assert.deepEqual(relevant, []);
  });
} finally {
  writeFileSync(join(OUT, 'hq-stations-e2e-results.json'), JSON.stringify({ ran_at: new Date().toISOString(), results, page_errors: pageErrors }, null, 2));
  await browser.close().catch(() => {});
  site.close(); supa.close(); rest.kill();
  if (!process.env.HQ_E2E_KEEP) { try { execFileSync('psql', ['-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', 'postgres', '-c', `drop database if exists ${DB}`], { stdio: 'ignore' }); } catch {} }
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
