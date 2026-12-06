/* The iPhone app's experience setting: per section, the native screens or the website page inside the app.

   GET   /v1/app/experience   public. The app reads it at launch, before anyone signs in, so it carries
                              nothing private: four section names, a mode each, and the page URL each section
                              opens in web mode. Any failure, including the pending SQL not being applied yet,
                              answers every section 'native' with source 'default', which is what the app
                              shows anyway. A read never breaks the app.
   PATCH /v1/app/experience   the house owner only: { section, mode }. Checked here (requireHouseOwner), then
                              again in the database (public.app_experience_set). 503 APP_EXPERIENCE_NOT_APPLIED
                              until supabase/pending/app_experience_settings_v1.sql is applied.

   The owner area (Control) is never a section: it is always native, so the screen that switches back can never
   be switched away. Contract: docs/control-plane/APP-EXPERIENCE.md */
import { PLATFORM_ORIGIN } from './platform/hosts.generated.js';
import { fail, reply } from './lib/http.js';

export const APP_EXPERIENCE_PATH = '/v1/app/experience';
export const APP_EXPERIENCE_SECTIONS = Object.freeze(['play', 'home', 'world', 'uprise']);
export const APP_EXPERIENCE_MODES = Object.freeze(['native', 'web']);
/* M is the front door (index.html, the table's platform.front_door_path); the platform root '/' is the World. */
const PAGES = Object.freeze({ play: '/listen.html', home: '/index.html', world: '/world-news.html', uprise: '/equity-uprise.html' });

export function webUrls(origin = PLATFORM_ORIGIN) {
  const base = String(origin).replace(/\/+$/, '');
  return Object.fromEntries(APP_EXPERIENCE_SECTIONS.map((s) => [s, base + PAGES[s]]));
}

/* only known sections with a known mode survive; every missing section is 'native' */
export function normalizeSections(input) {
  const out = {};
  for (const s of APP_EXPERIENCE_SECTIONS) out[s] = input && APP_EXPERIENCE_MODES.includes(input[s]) ? input[s] : 'native';
  return out;
}

function answer(request, env, body, status = 200, cache = 'private, no-store') {
  const res = reply(request, env, body, status);
  res.headers.set('cache-control', cache);
  res.headers.set('vary', 'origin, authorization');
  return res;
}

async function rpc(env, name, body, fetchImpl) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    redirect: 'manual', // workerd rejects 'error'; a 3xx is non-ok below and refused
    signal: AbortSignal.timeout(5000),
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body || {})
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) throw Object.assign(new Error('app experience rpc ' + res.status), { status: res.status, code: data && data.code, message_text: data && data.message });
  return data;
}

/* PostgREST says a function is unknown with 404 / PGRST202; Postgres with 42883 */
const notApplied = (error) => error && (error.status === 404 || error.code === 'PGRST202' || error.code === '42883');

export function shape(row, source) {
  return {
    sections: normalizeSections(row && row.sections),
    web_urls: webUrls(),
    updated_at: (row && typeof row.updated_at === 'string') ? row.updated_at : null,
    source,
    owner_area: 'native'
  };
}

export async function handleAppExperience(request, env, { requireHouseOwner, fetchImpl = fetch } = {}) {
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  if (path !== APP_EXPERIENCE_PATH) return null;

  if (request.method === 'GET') {
    try {
      const row = await rpc(env, 'app_experience_get', {}, fetchImpl);
      return answer(request, env, shape(row, 'owner'), 200, 'public, max-age=60');
    } catch {
      /* the default is the native app, so a failed read changes nothing for anyone */
      return answer(request, env, shape(null, 'default'), 200, 'public, max-age=30');
    }
  }

  if (request.method === 'PATCH') {
    let user;
    try { user = await requireHouseOwner(request, env); }
    catch (error) { return answer(request, env, { error: error.message || 'McCluster house owner access required' }, error.status === 401 ? 401 : (error.status === 503 ? 503 : 403)); }
    let body = null;
    try { body = await request.json(); } catch { body = null; }
    const section = body && body.section, mode = body && body.mode;
    if (!APP_EXPERIENCE_SECTIONS.includes(section)) return answer(request, env, { error: 'Unknown app section', sections: APP_EXPERIENCE_SECTIONS }, 400);
    if (!APP_EXPERIENCE_MODES.includes(mode)) return answer(request, env, { error: 'Mode must be native or web' }, 400);
    try {
      const row = await rpc(env, 'app_experience_set', { p_actor: user.id, p_section: section, p_mode: mode }, fetchImpl);
      return answer(request, env, shape(row, 'owner'));
    } catch (error) {
      if (notApplied(error)) return answer(request, env, { error: 'The app experience setting is not applied yet', code: 'APP_EXPERIENCE_NOT_APPLIED' }, 503);
      if (error.code === '42501') return answer(request, env, { error: 'McCluster house owner access required' }, 403);
      return answer(request, env, { error: 'The app experience setting could not be saved' }, 502);
    }
  }

  return fail(request, env, 'Method not allowed', 405);
}
