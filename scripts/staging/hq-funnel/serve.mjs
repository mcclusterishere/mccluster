// Equity Uprise HQ funnel staging: the free lab, cohort pilots and owner operations, end to end on one machine.
//
// Real pieces: the canonical cohort and learning migrations, the HQ stations pending file and the HQ free lab /
// pilot pending file, applied to a throwaway PostgreSQL 16 database (scripts/test-hq-free-lab-db.sh with KEEP_DB);
// the repository's PostgREST subset (scripts/staging/production/pglite-postgrest.mjs) serving that database; the
// real Worker handler (workers/mccluster/src/hq/stations.js → funnel.js) on a loopback port; the real pages.
// Test doubles, each labelled: Supabase Auth's /auth/v1/user (HS256 JWTs minted here for named staging personas),
// and a LOCAL STRIPE TEST STAND-IN for api.stripe.com that answers only to a test-mode key and moves no money.
// With HQ_REAL_STRIPE=1 and a Stripe test key in STRIPE_SECRET_KEY, Checkout goes to Stripe's real test mode
// instead (a live key is refused before any request).
//
// The PostgREST subset runs as the database owner, like the service role; RLS for the client roles is proven
// separately by supabase/tests/hq_free_lab.behaviour.sql. Nothing here touches production: no production URL,
// credential, database or deploy.
//
// Needs PostgreSQL 16 reachable as PGHOST/PGPORT/PGUSER (trust auth) and the `pg` client package
// (HQ_STAGING_PG=<dir containing node_modules/pg>, e.g. npm install --prefix /tmp/hqpg pg@8.13.1).
// Usage:
//   PGHOST=127.0.0.1 PGPORT=5497 PGUSER=postgres HQ_STAGING_PG=/tmp/hqpg node scripts/staging/hq-funnel/serve.mjs
// then open the printed entry point (http://127.0.0.1:4180/__staging/) and pick a persona.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startPostgrestShim } from '../production/pglite-postgrest.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const PG = { host: process.env.PGHOST || '127.0.0.1', port: process.env.PGPORT || '5497', user: process.env.PGUSER || 'postgres' };

export const PERSONAS = ['owner', 'learner_a', 'learner_b', 'learner_c', 'facilitator_a', 'facilitator_b', 'no_m_account'];

export async function startStaging({ db = 'hq_funnel_staging', sitePort = 4180, apiPort = 8790, supaPort = 8791, restPort = 8792, stripePort = 8793, log = console.log } = {}) {
  const realStripe = process.env.HQ_REAL_STRIPE === '1';
  if (realStripe && !process.env.STRIPE_SECRET_KEY) throw new Error('Real Stripe staging requires an explicit Stripe TEST key');
  // The stand-in credential is invented for this process and never sent to Stripe. No key-shaped fixture is
  // committed, and opting into real Stripe can never fall back to that invented credential.
  const testKey = process.env.STRIPE_SECRET_KEY || ['sk', 'test', 'LOCAL_STAND_IN', randomBytes(18).toString('hex')].join('_');
  if (!/^(sk|rk)_test_/.test(testKey)) throw new Error('Staging only ever uses a Stripe TEST key');
  /* ---------- database: the pending migrations, rehearsed ---------- */
  const migrationLog = execFileSync(join(ROOT, 'scripts/test-hq-free-lab-db.sh'), { env: { ...process.env, KEEP_DB: db, PGHOST: PG.host, PGPORT: PG.port, PGUSER: PG.user }, encoding: 'utf8' });
  const psql = (q) => execFileSync('psql', ['-h', PG.host, '-p', PG.port, '-U', PG.user, '-d', db, '-At', '-v', 'ON_ERROR_STOP=1', '-c', q], { encoding: 'utf8' }).trim();
  const U = Object.fromEntries(PERSONAS.map((p) => [p, randomUUID()]));
  const M = Object.fromEntries(PERSONAS.filter((p) => p !== 'no_m_account').map((p) => [p, randomUUID()]));
  const HOUSE = randomUUID();
  psql(`
    insert into auth.users(id,email) values ${PERSONAS.map((p) => `('${U[p]}','${p.replace('_', '-')}@staging.invalid')`).join(',')};
    insert into public.m_people(id) values ${Object.values(M).map((m) => `('${m}')`).join(',')};
    insert into public.m_auth_user_links(auth_user_id,m_uid) values ${Object.entries(M).map(([p, m]) => `('${U[p]}','${m}')`).join(',')};
    insert into public.orgs(id,slug,name,kind) values ('${HOUSE}','mccluster','McCluster','studio');
    insert into public.org_members(org_id,profile_id,role) values ('${HOUSE}','${U.owner}','owner');
  `);

  /* ---------- the PostgREST subset over pg ---------- */
  const pgDir = process.env.HQ_STAGING_PG;
  if (!pgDir) throw new Error('Set HQ_STAGING_PG to a directory with node_modules/pg (npm install --prefix <dir> pg@8.13.1)');
  const pg = createRequire(pathToFileURL(join(pgDir, 'package.json')))('pg');
  const pool = new pg.Pool({ host: PG.host, port: Number(PG.port), user: PG.user, database: db, max: 4 });
  const SECRET = randomBytes(32).toString('hex');
  const jwt = (claims) => {
    const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400, ...claims })).toString('base64url');
    return `${h}.${p}.${createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
  };
  const verify = (token) => {
    const [h, p, s] = String(token || '').split('.');
    if (!h || !p || !s || createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') !== s) return null;
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    return claims.exp > Date.now() / 1000 ? claims : null;
  };
  const SERVICE = jwt({ role: 'service_role' });
  const TOKENS = Object.fromEntries(PERSONAS.map((p) => [p, jwt({ role: 'authenticated', sub: U[p], email: `${p}@staging.invalid` })]));
  const rest = await startPostgrestShim({ db: { query: (sql, values) => pool.query(sql, values), native: false }, apiKey: SERVICE, port: restPort });

  /* ---------- Supabase double: Auth user + REST + private Storage (signed upload, list, signed read) ---------- */
  const objects = new Map(); const uploadTokens = new Map(); const readTokens = new Map();
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
  const supa = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks);
    const send = (status, data, headers = {}) => { res.writeHead(status, { ...cors, ...headers }); res.end(data); };
    const json = (status, obj) => send(status, JSON.stringify(obj), { 'content-type': 'application/json' });
    if (req.method === 'OPTIONS') return send(204, '');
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
    /* direct reads of a stored object without a signed token are refused, like the private buckets */
    if (u.pathname.startsWith('/storage/v1/object/')) return json(403, { error: 'private bucket' });
    if (u.pathname === '/auth/v1/user') {
      const c = verify((req.headers.authorization || '').replace(/^Bearer /i, ''));
      return c?.sub ? send(200, JSON.stringify({ id: c.sub, email: c.email }), { 'content-type': 'application/json' }) : send(401, '{"msg":"invalid JWT"}');
    }
    if (u.pathname.startsWith('/rest/v1/')) {
      const headers = { ...req.headers }; delete headers.host; delete headers['content-length'];
      const r = await fetch(`${rest.url}${u.pathname}${u.search}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
      return send(r.status, Buffer.from(await r.arrayBuffer()), { 'content-type': r.headers.get('content-type') || 'application/json' });
    }
    send(404, '{"error":"not in the staging double"}');
  });
  await new Promise((r) => supa.listen(supaPort, '127.0.0.1', r));

  const SITE = `http://127.0.0.1:${sitePort}`;
  /* ---------- local Stripe test stand-in (never Stripe; refuses anything but a test key) ---------- */
  const sessions = new Map();
  const STRIPE_PAGE = `http://127.0.0.1:${stripePort}`;
  const realFetch = globalThis.fetch;
  if (!realStripe) {
    globalThis.fetch = async (input, init = {}) => {
      const url = input instanceof Request ? input.url : String(input); // the Worker's Stripe client passes a URL object
      if (!url.startsWith('https://api.stripe.com/v1/')) return realFetch(input, init);
      const auth = new Headers(init.headers).get('authorization') || '';
      if (!/^Bearer (sk|rk)_test_/.test(auth)) return new Response(JSON.stringify({ error: { message: 'stand-in: test keys only' } }), { status: 401 });
      const path = url.slice('https://api.stripe.com/v1/'.length).split('?')[0];
      if (path === 'checkout/sessions' && (init.method || 'GET') === 'POST') {
        const form = new URLSearchParams(String(init.body || ''));
        const metadata = {}; for (const [k, v] of form) { const m = /^metadata\[(.+)\]$/.exec(k); if (m) metadata[m[1]] = v; }
        const id = `cs_test_${randomBytes(12).toString('hex')}`;
        const s = { id, object: 'checkout.session', livemode: false, mode: form.get('mode'), payment_status: 'unpaid', status: 'open', amount_total: Number(form.get('line_items[0][price_data][unit_amount]')), currency: form.get('line_items[0][price_data][currency]'), metadata, success_url: form.get('success_url'), cancel_url: form.get('cancel_url'), url: `${STRIPE_PAGE}/pay/${id}`, idempotency_key: new Headers(init.headers).get('idempotency-key') };
        sessions.set(id, s);
        return new Response(JSON.stringify(s), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      const m = /^checkout\/sessions\/(cs_test_[a-f0-9]+)$/.exec(path);
      if (m && sessions.has(m[1])) return new Response(JSON.stringify(sessions.get(m[1])), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ error: { message: 'stand-in: not supported' } }), { status: 404 });
    };
  }
  const stripePage = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const m = /^\/pay\/(cs_test_[a-f0-9]+)(\/confirm)?$/.exec(u.pathname);
    const s = m && sessions.get(m[1]);
    if (!s) { res.writeHead(404); return res.end('no such test session'); }
    /* the Worker names the platform's own pages for Stripe to return to; locally they are served at SITE */
    const local = (u2) => { try { const x = new URL(u2); return `${SITE}${x.pathname}${x.search}${x.hash}`; } catch { return SITE; } };
    if (m[2] && req.method === 'POST') { s.payment_status = 'paid'; s.status = 'complete'; res.writeHead(303, { location: local(s.success_url) }); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Local Stripe test stand-in</title>
      <body style="font:16px system-ui;padding:16px;max-width:560px;margin:auto"><h1>Local Stripe TEST stand-in</h1>
      <p>This is not Stripe and takes no card. It completes a test-mode Checkout Session so the HQ pilot payment state can be proven offline.</p>
      <p><b>${(s.amount_total / 100).toFixed(2)} ${String(s.currency).toUpperCase()}</b> · ${s.id}</p>
      <form method="post" action="/pay/${s.id}/confirm"><button style="min-height:48px;font-size:17px" data-test-pay>Pay (test)</button></form>
      <p><a href="${local(s.cancel_url)}">Cancel</a></p></body>`);
  });
  await new Promise((r) => stripePage.listen(stripePort, '127.0.0.1', r));

  /* ---------- the real Worker handler ---------- */
  const env = { SUPABASE_URL: `http://127.0.0.1:${supaPort}`, SUPABASE_SERVICE_ROLE_KEY: SERVICE, ALLOWED_ORIGINS: SITE, STRIPE_SECRET_KEY: testKey };
  const { handleHq } = await import(pathToFileURL(join(ROOT, 'workers/mccluster/src/hq/stations.js')));
  const sbH = { apikey: SERVICE, authorization: `Bearer ${SERVICE}` };
  /* authUser / requireHouseOwner: the logic of workers/mccluster/src/index.js */
  async function authUser(req, e) {
    const authorization = req.headers.get('authorization') || '';
    if (!authorization.toLowerCase().startsWith('bearer ')) return null;
    const r = await fetch(`${e.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: e.SUPABASE_SERVICE_ROLE_KEY, authorization } });
    return r.ok ? r.json() : null;
  }
  async function requireHouseOwner(req, e) {
    const user = await authUser(req, e);
    if (!user) throw Object.assign(new Error('Authentication required'), { status: 401 });
    const orgs = await (await fetch(`${e.SUPABASE_URL}/rest/v1/orgs?slug=eq.mccluster&select=id&limit=1`, { headers: sbH })).json();
    const rows = await (await fetch(`${e.SUPABASE_URL}/rest/v1/org_members?org_id=eq.${orgs?.[0]?.id}&profile_id=eq.${user.id}&role=eq.owner&select=org_id&limit=1`, { headers: sbH })).json();
    if (!rows?.length) throw Object.assign(new Error('McCluster house owner access required'), { status: 403 });
    return user;
  }
  const options = { authUser, requireHouseOwner };
  const api = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': SITE, 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-max-age': '600' }); return res.end(); }
    const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const request = new Request(`https://api.mccluster.org${req.url}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
    const r = (await handleHq(request, env, options)) || new Response('{"error":"not an HQ route"}', { status: 404 });
    const out = Object.fromEntries(r.headers); out['access-control-allow-origin'] = SITE; out.vary = [out.vary, 'Origin'].filter(Boolean).join(', ');
    res.writeHead(r.status, out); res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((r) => api.listen(apiPort, '127.0.0.1', r));
  const API = `http://127.0.0.1:${apiPort}`;

  /* ---------- the real pages, plus a persona picker ---------- */
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' };
  const signin = (p) => `<script>localStorage.setItem('mccdb_session', JSON.stringify({ access_token: ${JSON.stringify(TOKENS[p])}, refresh_token: 'staging-no-refresh', token_type: 'bearer', expires_at: Math.floor(Date.now()/1000) + 80000, user: { id: ${JSON.stringify(U[p])} } })); location.replace('/hq/');</script>`;
  const site = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__staging/' || u.pathname === '/__staging') {
      res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
      return res.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>HQ funnel staging</title><body style="font:16px system-ui;padding:16px;max-width:640px;margin:auto">
        <h1>Equity Uprise HQ funnel · local staging</h1><p>Pending migrations rehearsed on a throwaway PostgreSQL. Payments go to a local Stripe <b>test</b> stand-in unless HQ_REAL_STRIPE=1.</p>
        <p><a href="/hq/?src=staging">Open /hq/ signed out</a> · <a href="/__staging/signout">sign out</a></p>
        <ul>${PERSONAS.map((p) => `<li><a href="/__staging/as/${p}">Sign in as ${p}</a> <code>${U[p]}</code></li>`).join('')}</ul></body>`);
    }
    const as = /^\/__staging\/as\/([a-z_]+)$/.exec(u.pathname);
    if (as && TOKENS[as[1]]) { res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' }); return res.end(signin(as[1])); }
    if (u.pathname === '/__staging/signout') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end("<script>localStorage.removeItem('mccdb_session'); location.replace('/hq/');</script>"); }
    const p = join(ROOT, decodeURIComponent(u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname));
    if (!p.startsWith(ROOT) || !existsSync(p) || !statSync(p).isFile()) { res.writeHead(404); return res.end('not found'); }
    let data = readFileSync(p);
    if (extname(p) === '.html' && (u.pathname.startsWith('/hq/') || u.pathname === '/creator.html')) {
      data = Buffer.from(data.toString('utf8').replace('<head>', `<head>\n  <script>window.MCC_HQ_API_ORIGIN = ${JSON.stringify(API)};</script>`));
    }
    res.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  });
  await new Promise((r) => site.listen(sitePort, '127.0.0.1', r));

  const call = async (method, path, who, body, extraHeaders = {}) => {
    const headers = { 'content-type': 'application/json', origin: SITE, ...extraHeaders };
    if (who) headers.authorization = `Bearer ${TOKENS[who]}`;
    const r = await handleHq(new Request(`https://api.mccluster.org${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env, options);
    return { status: r.status, headers: r.headers, data: await r.json() };
  };
  log(`HQ funnel staging ready:\n  entry point  ${SITE}/__staging/\n  pages        ${SITE}/hq/\n  API (Worker) ${API}\n  database     ${db} on ${PG.host}:${PG.port}\n  Stripe       ${realStripe ? 'real Stripe TEST mode' : `local test stand-in ${STRIPE_PAGE}`}`);
  return {
    SITE, API, U, M, TOKENS, SERVICE, env, options, call, psql, sessions, objects, migrationLog, restRequests: rest.requests, supaUrl: `http://127.0.0.1:${supaPort}`,
    close: async () => { await Promise.all([rest.close(), new Promise((r) => supa.close(r)), new Promise((r) => api.close(r)), new Promise((r) => site.close(r)), new Promise((r) => stripePage.close(r))]); await pool.end(); globalThis.fetch = realFetch; },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await startStaging();
  process.on('SIGINT', async () => { await s.close(); process.exit(0); });
}
