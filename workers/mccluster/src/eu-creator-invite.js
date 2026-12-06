import { resolveWorkspaces } from './workspaces.js';
import { COOKIE_DOMAIN, SITE_HOSTS } from './platform/hosts.generated.js';

const PART = '[a-z0-9]+(?:-[a-z0-9]+)*';
const CODE = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' };
const reply = (obj, status = 200) => Response.json(obj, { status, headers });
const error = (message, status) => reply({ error: message }, status);
const slugOK = s => typeof s === 'string' && s.length <= 80 && new RegExp('^' + PART + '$').test(s);
const workspace = row => ({ slug: row.slug, name: String(row.name).slice(0, 100),
  brand: { accent: '#e8c877', ink: '#0a0807', surface: '#221c17' },
  public_posts: [] });
const role = row => row.role === 'viewer' ? 'member' : row.role;
const hex = data => Array.from(new Uint8Array(data), n => n.toString(16).padStart(2, '0')).join('');
const hash = code => crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)).then(hex);
const newCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  .replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

function stage(env, request) {
  if (env.EU_CREATOR_INVITE_STAGE !== 'private-staging' || !env.SUPABASE_SERVICE_ROLE_KEY) return false;
  try {
    const front = new URL(env.EU_CREATOR_STAGING_ORIGIN);
    const db = new URL(env.SUPABASE_URL);
    // Production is every site host and anything under it (the API host included), plus the canonical
    // Supabase project; hosts come from the generated site table, never literals here.
    const production = [...SITE_HOSTS, COOKIE_DOMAIN];
    const forbidden = h => production.some(x => h === x || h.endsWith('.' + x)) ||
      h === 'zmnhbrjyhxzhkxmhkexs' || h.startsWith('zmnhbrjyhxzhkxmhkexs.');
    return [front, db].every(u => u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' &&
      !u.search && !u.hash && !forbidden(u.hostname)) &&
      new URL(request.url).origin === front.origin;
  } catch { return false; }
}

async function db(env, action, code, actor, slug) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const response = await fetch(new URL('/rest/v1/rpc/eu_creator_invite_rpc', env.SUPABASE_URL), {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
    headers: { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({ p_action: action, p_hash: code ? await hash(code) : null, p_actor: actor || null, p_slug: slug || null }),
  });
  if (!response.ok) throw new Error('Database operation declined');
  return response.json();
}

function webPreview() {
  // Fragment is never sent by the browser. Static HTML contains no private workspace data.
  const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Equity Uprise staging invite</title><main><h1>Equity Uprise</h1><p>Private staging preview. Open the installed McCluster staging app to continue.</p>' +
    '<a id="open">Open Equity Uprise</a></main><script src="/v1/eu/open-invite.js"></script>';
  return new Response(html, { headers: { ...headers, 'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'" } });
}

export async function handleEuCreatorInvite(request, env, authUser) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (!path.startsWith('/v1/eu/') && !path.startsWith('/w/')) return null;
  if (!stage(env, request)) return error('Not found.', 404);
  if (path.startsWith('/w/')) return method === 'GET' && slugOK(path.slice(3)) ? webPreview() : error('Not found.', 404);
  if (path === '/v1/eu/open-invite.js' && method === 'GET') return new Response(
    "const a=document.getElementById('open'), c=new URLSearchParams(location.hash.slice(1)).get('invite'), s=location.pathname.slice(3);if(c&&/^[A-Za-z0-9_-]{43}$/.test(c)&&/^[a-z0-9-]{1,80}$/.test(s)){a.href='mcclusterstaging://invite/'+c+'?workspace='+s;}else{a.textContent='No valid invite in this link.';}",
    { headers: { ...headers, 'content-type': 'application/javascript; charset=utf-8' } });
  const match = path.match(/^\/v1\/eu\/workspaces\/([^/]+)\/(public|private|invites)$/);
  const readInvite = path === '/v1/eu/invite' && method === 'GET';
  const accept = path === '/v1/eu/invite/accept' && method === 'POST';
  const home = path === '/v1/eu/me/home' && method === 'GET';
  if (!readInvite && !accept && !home && !match) return error('Not found.', 404);
  if (match && (!slugOK(match[1]) || method !== (match[2] === 'invites' ? 'POST' : 'GET'))) return error('Not found.', 404);
  const invite = readInvite || accept;
  const code = invite ? request.headers.get('x-eu-invite') : null;
  const slug = match?.[1] ?? (invite ? request.headers.get('x-eu-workspace') : null);
  if (invite && (!CODE.test(code || '') || (slug != null && !slugOK(slug)))) return error('Invitation unavailable.', 404);
  try {
    const authenticated = accept || home || (match && match[2] !== 'public');
    const user = authenticated ? await authUser(request, env) : null;
    if (authenticated && !UUID.test(user?.id || '')) return error('Authentication required.', 401);
    if (home) {
      const membership = await resolveWorkspaces(env, user);
      const joined = [];
      for (const w of membership.workspaces.filter(w => w.enabled && slugOK(w.slug)).slice(0, 20)) {
        const row = await db(env, 'private', null, user.id, w.slug);
        if (row.state === 'valid') joined.push(workspace(row));
      }
      return reply({ joined, saved_artists: [], discovery_opt_in: false });
    }
    const action = readInvite ? 'inspect' : accept ? 'accept' : match[2] === 'invites' ? 'issue' : match[2];
    const issued = action === 'issue' ? newCode() : null;
    const row = await db(env, action, issued || code, user?.id, slug);
    if (readInvite) return reply({ state: row.state, expires_at: row.state === 'valid' ? row.expires_at : null,
      workspace: row.state === 'valid' ? workspace(row) : null });
    if (row.state === 'forbidden') return error('Workspace access denied.', 403);
    if (row.state === 'expired') return error('Invitation expired.', 410);
    if (row.state === 'used') return error('Invitation already used.', 409);
    if (row.state !== 'valid' && row.state !== 'already_member') return error('Not found.', 404);
    if (issued) {
      return reply({ code: issued, expires_at: row.expires_at,
        url: env.EU_CREATOR_STAGING_ORIGIN.replace(/\/$/, '') + '/w/' + row.slug + '#invite=' + issued,
        app_url: 'mcclusterstaging://invite/' + issued + '?workspace=' + row.slug }, 201);
    }
    if (action === 'accept') return reply({ joined: true, role: role(row), workspace: workspace(row) });
    if (action === 'private') return reply({ workspace: workspace(row), role: role(row),
      permissions: row.role === 'owner' ? ['read', 'invite'] : ['read'], private_posts: [] });
    return reply({ workspace: workspace(row) });
  } catch { return error('Equity Uprise staging service unavailable.', 503); }
}
