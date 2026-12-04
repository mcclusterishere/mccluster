/* Shared helpers for the Equity Uprise HQ routes (stations.js, funnel.js): errors, input checks, the service-role
   PostgREST call, the house org and the audit write. Moved unchanged from stations.js. */
import { recordAudit } from '../lib/audit.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bad(message, status = 400, extra = undefined) {
  return Object.assign(new Error(message), { status, extra });
}
export const q = encodeURIComponent;
export function uuid(value, name) {
  const v = String(value ?? '');
  if (!UUID.test(v)) throw bad(`${name} must be a UUID`);
  return v.toLowerCase();
}
export function text(value, name, min, max) {
  const v = String(value ?? '').trim();
  if (v.length < min || v.length > max) throw bad(`${name} must be ${min}–${max} characters`);
  return v;
}
export async function readJson(request) {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('object');
    return body;
  } catch { throw bad('Send a JSON object'); }
}
export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function shortRef(id) { return String(id).slice(0, 8); }

export function serviceHeaders(env, extra = {}) {
  return { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json', ...extra };
}
export async function db(env, path, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    method, headers: serviceHeaders(env, prefer ? { prefer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12_000),
  });
  const raw = await res.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  if (!res.ok) {
    /* A table the pending migration adds is missing: the station is not provisioned, not broken. */
    if (data?.code === 'PGRST205' || data?.code === '42P01' || (res.status === 404 && /relation|table/i.test(data?.message || ''))) {
      throw bad('HQ stations are not provisioned on this database yet', 503, { state: 'not_provisioned' });
    }
    if (res.status === 400 || res.status === 409) throw bad(data?.message || 'The record refused that change', 409);
    if (res.status === 403) throw bad('Not allowed', 403);
    throw bad('The record is unavailable right now', 503);
  }
  return data;
}
export const one = (rows) => (Array.isArray(rows) ? rows[0] || null : rows || null);

export async function houseOrgId(env) {
  const rows = await db(env, 'orgs?slug=eq.mccluster&select=id&limit=1');
  return rows?.[0]?.id || null;
}
export async function audit(env, user, event, resourceType, resourceId, detail) {
  const orgId = await houseOrgId(env).catch(() => null);
  return recordAudit(env, { orgId, actorUserId: user?.id, event, capability: 'hq.stations', resourceType, resourceId, detail });
}

/* ---------- who ---------- */
export async function signedIn(request, env, options) {
  const user = await options.authUser(request, env);
  if (!user?.id) throw bad('Sign in to open this station', 401, { state: 'signed_out' });
  return user;
}
