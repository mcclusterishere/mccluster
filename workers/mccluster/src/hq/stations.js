/* EQUITY UPRISE HQ STATIONS — one station ID, one app route, the existing permission checks.

   The HQ (the 3D building and its mobile scroll view) is a way in, never an authority. A station
   ID (production/hq-module-training-map-v1.json) is a display and navigation key: the station
   page at /hq/station.html?id=<station> is the one app route both entrances open, and every call
   it makes is decided here against the target's own membership. Contract and status register:
   docs/design/equity-uprise-building/HQ-STATION-WIRING.md.

   What a station opens (tables: supabase/pending/20261128190000_hq_stations_creator_studio_projects_v1.sql,
   plus the existing learning_* tables from 20261103182544_learning_evidence_v1.sql):
   - f4-recording-room   a private Creator Studio project. Only an active, unrevoked member of that
                         project may open it, record a consented take and play takes back. Takes live
                         in the private bucket creator-studio-takes behind short-lived signed URLs.
                         The person who recorded a take may withdraw their consent: the row and its
                         audit trail stay, playback stops for good, other members stop seeing it.
   - f4-listening-wall   the same kind of binding, playback only (wiring step "listen"): members play
                         the project's ready takes; nothing is recorded or withdrawn there.
   - f1-orientation      a synthetic cohort exercise (a learning HSEEP exercise), check-in
   - f5-source-review    the same exercise: a participant submits a synthetic evidence packet onto
                         their hash-chained lab session; a facilitator rates it (HSEEP P/S/M/U)
   - f6-tabletop-briefing the same exercise: the facilitator's hotwash and AAR (draft, then final)
   Every other station is not wired and answers so.

   Who: signed in is the M Account (authUser). Owner controls are the house owner (requireHouseOwner).
   A participant is a project member (creator_studio_project_members) or a cohort seat
   (action_cohort_members via m_auth_user_links). A facilitator is the existing learning reviewer
   test (learning_user_is_reviewer: the house owner or an active learning_reviewers row). An admin
   label never grants a project: the house owner opens a project only as one of its members.
   Every write is recorded in control_audit (lib/audit.js) under the house org.

   GET  /v1/hq/stations                                   public directory: id, floor, wiring, route
   GET  /v1/hq/stations/:id                               signed in: the station's private view or why not
   POST /v1/hq/stations/f4-recording-room/takes           consent + a signed upload for one take
   POST /v1/hq/stations/f4-recording-room/takes/:take/finalize
   POST /v1/hq/stations/f4-recording-room/takes/:take/play   short-lived playback link
   POST /v1/hq/stations/f4-recording-room/takes/:take/withdraw   the recorder withdraws consent
   POST /v1/hq/stations/f4-listening-wall/takes/:take/play   short-lived playback link (playback only)
   POST /v1/hq/stations/f1-orientation/checkin
   POST /v1/hq/stations/f5-source-review/evidence
   POST /v1/hq/stations/f5-source-review/review           facilitator
   POST /v1/hq/stations/f6-tabletop-briefing/debrief      facilitator
   GET  /v1/hq/admin/state                                house owner: bindings, projects, members
   GET  /v1/hq/admin/audit                                house owner: the HQ rows of control_audit
   POST /v1/hq/admin/projects                             house owner: a private project (owner is its first member)
   POST /v1/hq/admin/projects/:id/members                 house owner: grant { user_id }
   POST /v1/hq/admin/projects/:id/members/:user/revoke    house owner
   POST /v1/hq/admin/projects/:id/takes/:take/withdraw     house owner, on the recorder's request (reason required)
   POST /v1/hq/admin/exercises                            house owner: a synthetic exercise for a cohort
   POST /v1/hq/admin/stations/:id/binding                 house owner: bind / switch a station */

import MAP from '../../../../docs/design/equity-uprise-building/production/hq-module-training-map-v1.json' with { type: 'json' };
import { fail, reply } from '../lib/http.js';
import { recordAudit } from '../lib/audit.js';
import { registry as learningRegistry } from '../prim3/learning.js';

export const HQ_PATH = '/v1/hq';
export const TAKE_BUCKET = 'creator-studio-takes';
export const CONSENT_VERSION = 'hq-booth-test-take-v1';
export const CONSENT_STATEMENT = 'I agree to record a short test take in this private Creator Studio project. '
  + 'Only active members of this project can play it back. It is not published, shared or used for training, '
  + 'and I can ask the project owner to remove it.';
export const EXERCISE_PACK = 'hseep-building-safety';
export const EXERCISE_SCENARIO = 'EU-HSEEP-SHELTER-WEATHER-V1';
export const PACKET_ACTION = 'hq.f5.evidence_packet';
export const CHECKIN_ACTION = 'hq.f1.checkin';

const TAKE_TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a' };
const MAX_TAKE_BYTES = 25 * 1024 * 1024;
const MAX_TAKE_MS = 10 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATION_ID = /^(b1|f[1-6]|l7)-[a-z0-9-]{2,60}$/;
const RATINGS = new Set(['P', 'S', 'M', 'U']);
const OBSERVATIONS = new Set(['strength', 'area_for_improvement']);
const LISTEN = 'listen';

/* ---------- the station register (from the map; the map is the contract) ---------- */
const STATIONS = new Map(MAP.stations.map((s) => [s.id, s]));
const FLOORS = new Map(MAP.floors.map((f) => [f.id, f]));
export function stationById(id) { return STATIONS.get(id) || null; }
/* The public directory: what each station is and whether it is live, gated or not wired right now. It reads only
   which stations are bound and switched on (never what they are bound to), so it is safe for a guest. */
export async function publicDirectory(env) {
  let bound = null;
  let provisioned = true;
  if (env?.SUPABASE_URL && env?.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const rows = await db(env, 'hq_station_bindings?select=station_id,enabled,target_kind');
      bound = new Map((rows || []).map((r) => [r.station_id, r]));
    } catch (error) {
      if (error?.extra?.state === 'not_provisioned') provisioned = false;
      else bound = null;
    }
  } else provisioned = false;
  const status = (s) => {
    if (s.wiring.state !== 'wired') return { status: 'not_wired', reason: null };
    if (!provisioned) return { status: 'gated', reason: 'not_provisioned' };
    if (!bound) return { status: 'gated', reason: 'unavailable' };
    const b = bound.get(s.id);
    if (!b) return { status: 'gated', reason: 'not_bound' };
    if (!b.enabled) return { status: 'gated', reason: 'disabled' };
    if (b.target_kind !== s.wiring.kind) return { status: 'gated', reason: 'misbound' };
    return { status: 'live', reason: null };
  };
  return {
    contract: 'hq-module-training-map-v1',
    map_status: MAP.status,
    floors: MAP.floors.map((f) => ({
      id: f.id,
      title: f.title,
      training: f.training,
      interior: f.interior || null,
      stations: MAP.stations.filter((s) => s.floor === f.id).map((s) => ({
        id: s.id,
        module: s.module,
        screen: s.screen,
        activity: s.activity,
        access: s.access,
        ...status(s),
        note: s.wiring.note,
        route: s.wiring.route,
        kind: s.wiring.kind,
        step: s.wiring.step,
        synthetic: s.wiring.kind === 'hseep_exercise',
        interior: s.interior || null,
      })),
    })),
  };
}

/* ---------- small helpers ---------- */
function bad(message, status = 400, extra = undefined) {
  return Object.assign(new Error(message), { status, extra });
}
const q = encodeURIComponent;
function uuid(value, name) {
  const v = String(value ?? '');
  if (!UUID.test(v)) throw bad(`${name} must be a UUID`);
  return v.toLowerCase();
}
function text(value, name, min, max) {
  const v = String(value ?? '').trim();
  if (v.length < min || v.length > max) throw bad(`${name} must be ${min}–${max} characters`);
  return v;
}
async function readJson(request) {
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
function shortRef(id) { return String(id).slice(0, 8); }

function serviceHeaders(env, extra = {}) {
  return { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json', ...extra };
}
async function db(env, path, { method = 'GET', body, prefer } = {}) {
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
const one = (rows) => (Array.isArray(rows) ? rows[0] || null : rows || null);

async function houseOrgId(env) {
  const rows = await db(env, 'orgs?slug=eq.mccluster&select=id&limit=1');
  return rows?.[0]?.id || null;
}
async function audit(env, user, event, resourceType, resourceId, detail) {
  const orgId = await houseOrgId(env).catch(() => null);
  return recordAudit(env, { orgId, actorUserId: user?.id, event, capability: 'hq.stations', resourceType, resourceId, detail });
}

/* ---------- who ---------- */
async function signedIn(request, env, options) {
  const user = await options.authUser(request, env);
  if (!user?.id) throw bad('Sign in to open this station', 401, { state: 'signed_out' });
  return user;
}
async function houseOwner(request, env, options) {
  return options.requireHouseOwner(request, env);
}
async function isFacilitator(env, userId) {
  const res = await db(env, 'rpc/learning_user_is_reviewer', { method: 'POST', body: { p_user: userId } });
  return res === true;
}
async function cohortSeat(env, userId, cohortId) {
  const links = await db(env, `m_auth_user_links?auth_user_id=eq.${q(userId)}&select=m_uid,m_people!inner(status)&limit=1`);
  const link = one(links);
  if (!link?.m_uid || link.m_people?.status !== 'active') return false;
  const seats = await db(env, `action_cohort_members?cohort_id=eq.${q(cohortId)}&m_uid=eq.${q(link.m_uid)}&select=cohort_id,action_cohorts!inner(status)&limit=1`);
  const seat = one(seats);
  return Boolean(seat && seat.action_cohorts?.status === 'active');
}

/* ---------- resolving a station for a caller (fails closed, says why) ---------- */
async function binding(env, stationId) {
  return one(await db(env, `hq_station_bindings?station_id=eq.${q(stationId)}&select=*&limit=1`));
}
function wiredOrRefuse(station) {
  if (!station) throw bad('There is no station with that ID', 404, { state: 'unknown' });
  if (station.wiring.state !== 'wired') {
    throw bad('This station is not wired to an app yet', 409, { state: 'not_wired', note: station.wiring.note });
  }
}
async function boundOrRefuse(env, station) {
  const b = await binding(env, station.id);
  if (!b) throw bad('The owner has not bound this station yet', 409, { state: 'gated', reason: 'not_bound' });
  if (!b.enabled) throw bad('The owner has switched this station off', 409, { state: 'gated', reason: 'disabled' });
  if (b.target_kind !== station.wiring.kind) throw bad('This station is bound to the wrong kind of record', 409, { state: 'gated', reason: 'misbound' });
  return b;
}

async function studioMembership(env, projectId, userId) {
  const project = one(await db(env, `creator_studio_projects?id=eq.${q(projectId)}&select=id,title,synthetic,archived_at&limit=1`));
  if (!project || project.archived_at) throw bad('This project is not available', 403, { state: 'denied', reason: 'project_unavailable' });
  const member = one(await db(env, `creator_studio_project_members?project_id=eq.${q(projectId)}&user_id=eq.${q(userId)}&select=role,revoked_at&limit=1`));
  if (!member) throw bad('You are not assigned to this private project', 403, { state: 'denied', reason: 'not_assigned', account_id: userId });
  if (member.revoked_at) throw bad('Your access to this private project was revoked', 403, { state: 'denied', reason: 'revoked', account_id: userId });
  return { project, role: member.role };
}

async function exerciseAccess(env, b, userId) {
  const exercise = one(await db(env, `learning_hseep_exercises?id=eq.${q(b.target_id)}&select=id,title,status,scenario_id,pack_id,mode,conducted_at,hotwash_notes,hotwash_recorded_at&limit=1`));
  if (!exercise || exercise.mode !== 'SIMULATION') throw bad('This exercise is not available', 403, { state: 'denied', reason: 'exercise_unavailable' });
  const facilitator = await isFacilitator(env, userId);
  const seat = facilitator ? false : await cohortSeat(env, userId, b.cohort_id);
  if (!facilitator && !seat) throw bad('You do not hold a seat in the cohort assigned to this exercise', 403, { state: 'denied', reason: 'not_assigned', account_id: userId });
  return { exercise, role: facilitator ? 'facilitator' : 'participant' };
}

async function resolve(request, env, options, stationId) {
  const station = stationById(stationId);
  wiredOrRefuse(station);
  const user = await signedIn(request, env, options);
  const b = await boundOrRefuse(env, station);
  if (station.wiring.kind === 'creator_studio_project') {
    const access = await studioMembership(env, b.target_id, user.id);
    return { station, user, binding: b, ...access };
  }
  const access = await exerciseAccess(env, b, user.id);
  return { station, user, binding: b, ...access };
}

/* ---------- views ---------- */
async function consent() {
  return { version: CONSENT_VERSION, statement: CONSENT_STATEMENT, sha256: await sha256Hex(CONSENT_STATEMENT) };
}
function listenOnly(station) { return station.wiring.step === LISTEN; }
async function studioView(env, ctx) {
  const listen = listenOnly(ctx.station);
  /* Ready takes for every member. A withdrawn take is shown only to the person who recorded it (as withdrawn,
     never playable), so they can see their withdrawal took effect; the playback-only wall never lists it. */
  const statuses = listen ? 'eq.ready' : 'in.(ready,withdrawn)';
  const rows = await db(env, `creator_studio_takes?project_id=eq.${q(ctx.project.id)}&status=${statuses}&select=id,label,status,created_by,created_at,duration_ms,byte_size,content_type,consent_version,consented_at,withdrawn_at&order=created_at.desc&limit=100`);
  const takes = (rows || [])
    .filter((t) => t.status === 'ready' || t.created_by === ctx.user.id)
    .slice(0, 50)
    .map((t) => ({ ...t, created_by: undefined, mine: t.created_by === ctx.user.id, withdrawn_at: t.withdrawn_at || null }));
  return {
    kind: 'creator_studio_project',
    mode: listen ? 'listen' : 'record',
    project: { id: ctx.project.id, title: ctx.project.title, synthetic: ctx.project.synthetic },
    role: ctx.role,
    consent: listen ? null : await consent(),
    takes,
  };
}

async function participantRow(env, exerciseId, userId) {
  return one(await db(env, `learning_hseep_participants?exercise_id=eq.${q(exerciseId)}&user_id=eq.${q(userId)}&exercise_role=eq.player&select=id,session_id,created_at&limit=1`));
}
async function packets(env, sessionIds) {
  if (!sessionIds.length) return [];
  return (await db(env, `learning_evidence_events?session_id=in.(${sessionIds.map(q).join(',')})&action_id=eq.${q(PACKET_ACTION)}&select=session_id,seq,payload,occurred_at,event_hash,prev_hash&order=occurred_at.asc&limit=500`)) || [];
}
function packetRef(sessionId, seq) { return `[packet ${sessionId}:${seq}]`; }

async function exerciseView(env, ctx) {
  const { exercise } = ctx;
  const step = ctx.station.wiring.step;
  const base = {
    kind: 'hseep_exercise',
    synthetic: true,
    step,
    role: ctx.role,
    exercise: { id: exercise.id, title: exercise.title, status: exercise.status, scenario_id: exercise.scenario_id },
    criteria: scenarioCriteria(),
  };
  const evaluations = (await db(env, `learning_hseep_evaluations?exercise_id=eq.${q(exercise.id)}&select=id,criterion_id,objective_id,rating,observation_type,observation,recorded_at,evaluator_id&order=recorded_at.asc&limit=500`)) || [];
  const reviewedRefs = new Set(evaluations.map((e) => (/^\[packet [^\]]+\]/.exec(e.observation) || [])[0]).filter(Boolean));
  if (ctx.role === 'participant') {
    const p = await participantRow(env, exercise.id, ctx.user.id);
    const mine = p?.session_id ? await packets(env, [p.session_id]) : [];
    return {
      ...base,
      me: {
        checked_in: Boolean(p),
        checked_in_at: p?.created_at || null,
        packets: mine.map((m) => ({ seq: m.seq, occurred_at: m.occurred_at, payload: m.payload, event_hash: m.event_hash, reviewed: reviewedRefs.has(packetRef(m.session_id, m.seq)) })),
        reviews: evaluations.filter((e) => p?.session_id && e.observation.startsWith(`[packet ${p.session_id}:`)).map((e) => ({ rating: e.rating, observation_type: e.observation_type, observation: e.observation.replace(/^\[packet [^\]]+\]\s*/, ''), criterion_id: e.criterion_id, recorded_at: e.recorded_at })),
      },
      debrief: exercise.status === 'aar_final' ? await aarView(env, exercise) : null,
    };
  }
  const roster = (await db(env, `learning_hseep_participants?exercise_id=eq.${q(exercise.id)}&exercise_role=eq.player&select=user_id,session_id,created_at&order=created_at.asc&limit=200`)) || [];
  const all = await packets(env, roster.map((r) => r.session_id).filter(Boolean));
  return {
    ...base,
    roster: roster.map((r) => ({ participant: shortRef(r.user_id), checked_in_at: r.created_at, packets: all.filter((x) => x.session_id === r.session_id).length })),
    packets: all.map((m) => ({ session_id: m.session_id, participant: shortRef(roster.find((r) => r.session_id === m.session_id)?.user_id || ''), seq: m.seq, occurred_at: m.occurred_at, payload: m.payload, event_hash: m.event_hash, reviewed: reviewedRefs.has(packetRef(m.session_id, m.seq)) })),
    evaluations: evaluations.map((e) => ({ ...e, evaluator_id: undefined, evaluator: shortRef(e.evaluator_id) })),
    debrief: await aarView(env, exercise),
  };
}
async function aarView(env, exercise) {
  const aar = one(await db(env, `learning_hseep_aar?exercise_id=eq.${q(exercise.id)}&select=status,summary,strengths,areas_for_improvement,finalized_at,updated_at&limit=1`));
  return { hotwash_notes: exercise.hotwash_notes || null, hotwash_recorded_at: exercise.hotwash_recorded_at || null, aar };
}
function scenarioCriteria() {
  const reg = learningRegistry();
  const pack = reg.packs.get(EXERCISE_PACK);
  const scenario = pack?.scenarios.get(EXERCISE_SCENARIO);
  return scenario ? [...scenario.eeg] : [];
}

/* ---------- F4 recording booth ---------- */
async function createTake(request, env, ctx) {
  const body = await readJson(request);
  const c = body.consent || {};
  const expected = await consent();
  if (c.accepted !== true || c.version !== expected.version || c.sha256 !== expected.sha256) {
    throw bad('Read and accept the current recording consent first', 400, { state: 'consent_required' });
  }
  const type = String(body.content_type || '').toLowerCase().split(';')[0].trim();
  const ext = TAKE_TYPES[type];
  if (!ext) throw bad('Record as WebM, Ogg or MP4 audio');
  const size = Number(body.byte_size);
  if (!(Number.isInteger(size) && size > 0)) throw bad('byte_size is required');
  if (size > MAX_TAKE_BYTES) throw bad('A test take is limited to 25 MB', 413);
  const duration = body.duration_ms == null ? null : Number(body.duration_ms);
  if (duration !== null && !(Number.isInteger(duration) && duration >= 0 && duration <= MAX_TAKE_MS)) throw bad('duration_ms is out of range');
  const label = text(body.label || 'Test take', 'label', 1, 80);
  const id = crypto.randomUUID();
  const path = `${ctx.project.id}/${id}.${ext}`;
  const now = new Date().toISOString();
  const row = one(await db(env, 'creator_studio_takes', {
    method: 'POST', prefer: 'return=representation',
    body: { id, project_id: ctx.project.id, created_by: ctx.user.id, label, consent_version: expected.version, consent_statement_sha256: expected.sha256, consented_at: now, storage_path: path, content_type: type, byte_size: size, duration_ms: duration },
  }));
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/upload/sign/${TAKE_BUCKET}/${path}`, {
    method: 'POST', headers: serviceHeaders(env), signal: AbortSignal.timeout(12_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) throw bad('Could not prepare the upload', 502);
  const audited = await audit(env, ctx.user, 'hq.studio.take_consented', 'creator_studio_take', id, { station: ctx.station.id, project_id: ctx.project.id, consent_version: expected.version, content_type: type, byte_size: size });
  return { ok: true, take: { id: row?.id || id, status: 'pending' }, upload: { url: `${env.SUPABASE_URL}/storage/v1${data.url}`, method: 'PUT', content_type: type, max_bytes: MAX_TAKE_BYTES }, audit: audited };
}
async function takeRow(env, ctx, takeId) {
  const row = one(await db(env, `creator_studio_takes?id=eq.${q(uuid(takeId, 'take id'))}&project_id=eq.${q(ctx.project.id)}&select=*&limit=1`));
  if (!row) throw bad('No such take in this project', 404);
  return row;
}
async function finalizeTake(env, ctx, takeId) {
  const row = await takeRow(env, ctx, takeId);
  if (row.created_by !== ctx.user.id) throw bad('Only the person who recorded a take finishes it', 403);
  if (row.status === 'ready') return { ok: true, take: { id: row.id, status: 'ready' } };
  if (row.status === 'withdrawn') throw bad('This take was withdrawn', 409, { state: 'withdrawn' });
  const [folder, name] = row.storage_path.split('/');
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/list/${TAKE_BUCKET}`, {
    method: 'POST', headers: serviceHeaders(env), body: JSON.stringify({ prefix: folder, search: name, limit: 1 }), signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw bad('Could not check the uploaded take', 503);
  const listed = (await res.json().catch(() => [])).find((r) => r?.name === name);
  if (!listed) throw bad('The take has not finished uploading', 409, { state: 'upload_missing' });
  const size = Number(listed.metadata?.size || row.byte_size);
  if (!(size > 0 && size <= MAX_TAKE_BYTES)) throw bad('The uploaded take is empty or too large', 409);
  const now = new Date().toISOString();
  await db(env, `creator_studio_takes?id=eq.${q(row.id)}&status=eq.pending`, { method: 'PATCH', body: { status: 'ready', finalized_at: now, byte_size: size } });
  const audited = await audit(env, ctx.user, 'hq.studio.take_saved', 'creator_studio_take', row.id, { station: ctx.station.id, project_id: ctx.project.id, byte_size: size });
  return { ok: true, take: { id: row.id, status: 'ready', byte_size: size }, audit: audited };
}
async function playTake(env, ctx, takeId) {
  const row = await takeRow(env, ctx, takeId);
  if (row.status === 'withdrawn') throw bad('Consent for this take was withdrawn; it is not played again', 410, { state: 'withdrawn' });
  if (row.status !== 'ready') throw bad('This take is not finished', 409);
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/sign/${TAKE_BUCKET}/${row.storage_path}`, {
    method: 'POST', headers: serviceHeaders(env), body: JSON.stringify({ expiresIn: 120 }), signal: AbortSignal.timeout(12_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.signedURL) throw bad('Could not prepare playback', 502);
  return { ok: true, url: `${env.SUPABASE_URL}/storage/v1${data.signedURL}`, expires_in: 120, content_type: row.content_type };
}
/* Consent withdrawal. The row, its consent record and the audit trail stay; the take is never played again and
   other members stop seeing it. The file stays in the private bucket (no deletion through this path) until the
   owner sets a retention rule: see HQ-STATION-WIRING.md. Idempotent. */
async function markWithdrawn(env, actor, row, reason, how) {
  if (row.status === 'withdrawn') return { ok: true, take: { id: row.id, status: 'withdrawn' }, already: true };
  const now = new Date().toISOString();
  await db(env, `creator_studio_takes?id=eq.${q(row.id)}&status=in.(pending,ready)`, {
    method: 'PATCH', body: { status: 'withdrawn', withdrawn_at: now, withdrawn_by: actor.id, withdrawal_reason: reason },
  });
  const audited = await audit(env, actor, 'hq.studio.take_withdrawn', 'creator_studio_take', row.id, { project_id: row.project_id, by: how, previous_status: row.status, reason: reason ? 'given' : null });
  return { ok: true, take: { id: row.id, status: 'withdrawn', withdrawn_at: now }, audit: audited };
}
async function withdrawReason(request, required) {
  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
  const raw = body.reason == null ? '' : String(body.reason).trim();
  if (!raw && !required) return null;
  return text(raw, 'reason', 3, 400);
}
async function withdrawTake(request, env, ctx, takeId) {
  const row = await takeRow(env, ctx, takeId);
  if (row.created_by !== ctx.user.id) throw bad('Only the person who recorded a take can withdraw it here; ask the owner to withdraw it for you', 403);
  const reason = await withdrawReason(request, false);
  return markWithdrawn(env, ctx.user, row, reason, 'recorder');
}

/* ---------- synthetic cohort exercise ---------- */
function requireSynthetic(body) {
  if (body.synthetic_ack !== true) throw bad('Confirm this is a synthetic exercise with fictional data only', 400, { state: 'synthetic_ack_required' });
}
async function checkin(request, env, ctx) {
  const body = await readJson(request);
  requireSynthetic(body);
  if (ctx.role !== 'participant') throw bad('Facilitators run the exercise; they do not check in as players', 409);
  const existing = await participantRow(env, ctx.exercise.id, ctx.user.id);
  if (existing?.session_id) return { ok: true, checked_in: true, already: true };
  const reg = learningRegistry();
  const pack = reg.packs.get(EXERCISE_PACK);
  if (!pack?.scenarios.has(EXERCISE_SCENARIO)) throw bad('The exercise scenario is not bundled', 503);
  const session = one(await db(env, 'learning_lab_sessions', {
    method: 'POST', prefer: 'return=representation',
    body: { user_id: ctx.user.id, pack_id: EXERCISE_PACK, pack_version: pack.pack_version, scenario_id: EXERCISE_SCENARIO, mode: 'SIMULATION', execution_target: 'SANDBOX', exercise_id: ctx.exercise.id },
  }));
  await db(env, 'learning_evidence_events', {
    method: 'POST',
    body: { session_id: session.id, user_id: ctx.user.id, seq: 1, event_hash: '0'.repeat(64), event_type: 'start', action_id: CHECKIN_ACTION, status: 'info', actor_role: 'player', payload: { station: ctx.station.id, synthetic: true } },
  });
  if (existing) await db(env, `learning_hseep_participants?id=eq.${q(existing.id)}`, { method: 'PATCH', body: { session_id: session.id } });
  else await db(env, 'learning_hseep_participants', { method: 'POST', body: { exercise_id: ctx.exercise.id, user_id: ctx.user.id, exercise_role: 'player', session_id: session.id } });
  const audited = await audit(env, ctx.user, 'hq.exercise.checked_in', 'hseep_exercise', ctx.exercise.id, { station: ctx.station.id, session_id: session.id, synthetic: true });
  return { ok: true, checked_in: true, audit: audited };
}

function sources(value) {
  if (!Array.isArray(value) || value.length < 2 || value.length > 5) throw bad('Compare two to five sources');
  return value.map((s, i) => ({ label: text(s?.label, `source ${i + 1}`, 3, 160), stance: text(s?.stance || 'unstated', `source ${i + 1} stance`, 3, 200), synthetic: true }));
}
async function submitEvidence(request, env, ctx) {
  const body = await readJson(request);
  requireSynthetic(body);
  if (ctx.role !== 'participant') throw bad('Facilitators review packets; participants submit them', 409);
  const p = await participantRow(env, ctx.exercise.id, ctx.user.id);
  if (!p?.session_id) throw bad('Check in at Floor 1 first', 409, { state: 'checkin_required' });
  const payload = {
    station: ctx.station.id,
    synthetic: true,
    sources: sources(body.sources),
    uncertainty: text(body.uncertainty, 'uncertainty', 10, 1200),
    conclusion: text(body.conclusion, 'conclusion', 10, 1200),
  };
  const row = one(await db(env, 'learning_evidence_events', {
    method: 'POST', prefer: 'return=representation',
    body: { session_id: p.session_id, user_id: ctx.user.id, seq: 1, event_hash: '0'.repeat(64), event_type: 'artifact', action_id: PACKET_ACTION, status: 'info', actor_role: 'player', payload },
  }));
  const audited = await audit(env, ctx.user, 'hq.exercise.evidence_submitted', 'hseep_exercise', ctx.exercise.id, { station: ctx.station.id, session_id: p.session_id, seq: row?.seq, event_hash: row?.event_hash, synthetic: true });
  return { ok: true, packet: { seq: row?.seq, event_hash: row?.event_hash }, audit: audited };
}

async function reviewEvidence(request, env, ctx) {
  if (ctx.role !== 'facilitator') throw bad('Only a facilitator reviews evidence packets', 403);
  const body = await readJson(request);
  const sessionId = uuid(body.session_id, 'session_id');
  const seq = Number(body.seq);
  if (!Number.isInteger(seq) || seq < 1) throw bad('seq is required');
  const session = one(await db(env, `learning_lab_sessions?id=eq.${q(sessionId)}&exercise_id=eq.${q(ctx.exercise.id)}&select=id&limit=1`));
  if (!session) throw bad('That session is not part of this exercise', 404);
  const packet = one(await db(env, `learning_evidence_events?session_id=eq.${q(sessionId)}&seq=eq.${seq}&action_id=eq.${q(PACKET_ACTION)}&select=seq&limit=1`));
  if (!packet) throw bad('No evidence packet at that sequence', 404);
  const rating = String(body.rating || '');
  if (!RATINGS.has(rating)) throw bad('rating must be P, S, M or U');
  const kind = String(body.observation_type || '');
  if (!OBSERVATIONS.has(kind)) throw bad('observation_type must be strength or area_for_improvement');
  const criterion = scenarioCriteria().includes(body.criterion_id) ? body.criterion_id : null;
  if (!criterion) throw bad('criterion_id must be one of this scenario\'s evaluation criteria');
  const observation = `${packetRef(sessionId, seq)} ${text(body.observation, 'observation', 3, 3800)}`;
  const row = one(await db(env, 'learning_hseep_evaluations', {
    method: 'POST', prefer: 'return=representation',
    body: { exercise_id: ctx.exercise.id, evaluator_id: ctx.user.id, criterion_id: criterion, rating, observation_type: kind, observation, source: 'human' },
  }));
  const audited = await audit(env, ctx.user, 'hq.exercise.evidence_reviewed', 'hseep_exercise', ctx.exercise.id, { station: ctx.station.id, session_id: sessionId, seq, rating, evaluation_id: row?.id });
  return { ok: true, evaluation: { id: row?.id, rating }, audit: audited };
}

async function debrief(request, env, ctx) {
  if (ctx.role !== 'facilitator') throw bad('Only a facilitator records the debrief', 403);
  const body = await readJson(request);
  requireSynthetic(body);
  const hotwash = text(body.hotwash_notes, 'hotwash_notes', 10, 20000);
  const summary = text(body.summary, 'summary', 10, 20000);
  const list = (v, name) => {
    if (!Array.isArray(v) || v.length > 20) throw bad(`${name} must be a list of up to 20 items`);
    return v.map((x, i) => text(x, `${name} ${i + 1}`, 3, 400));
  };
  const strengths = list(body.strengths || [], 'strengths');
  const afi = list(body.areas_for_improvement || [], 'areas_for_improvement');
  const finalize = body.finalize === true;
  if (finalize) {
    const reviewed = await db(env, `learning_hseep_evaluations?exercise_id=eq.${q(ctx.exercise.id)}&select=id&limit=1`);
    if (!reviewed?.length) throw bad('Review at least one evidence packet at Floor 5 before finalizing', 409, { state: 'review_required' });
  }
  if (ctx.exercise.status === 'aar_final' || ctx.exercise.status === 'closed') throw bad('This debrief is final', 409);
  const now = new Date().toISOString();
  await db(env, `learning_hseep_exercises?id=eq.${q(ctx.exercise.id)}`, {
    method: 'PATCH',
    body: { hotwash_notes: hotwash, hotwash_recorded_at: now, hotwash_recorded_by: ctx.user.id, status: finalize ? 'aar_final' : 'aar_draft', conducted_at: ctx.exercise.conducted_at || now },
  });
  await db(env, 'learning_hseep_aar?on_conflict=exercise_id', {
    method: 'POST', prefer: 'resolution=merge-duplicates',
    body: { exercise_id: ctx.exercise.id, status: finalize ? 'final' : 'draft', summary, strengths, areas_for_improvement: afi, drafted_by: ctx.user.id, finalized_by: finalize ? ctx.user.id : null, finalized_at: finalize ? now : null },
  });
  const audited = await audit(env, ctx.user, finalize ? 'hq.exercise.debrief_finalized' : 'hq.exercise.debrief_drafted', 'hseep_exercise', ctx.exercise.id, { station: ctx.station.id, strengths: strengths.length, areas_for_improvement: afi.length });
  return { ok: true, status: finalize ? 'aar_final' : 'aar_draft', audit: audited };
}

/* ---------- owner controls ---------- */
async function adminState(env) {
  const [bindings, projects, members, takes] = await Promise.all([
    db(env, 'hq_station_bindings?select=*&order=station_id.asc'),
    db(env, 'creator_studio_projects?select=id,title,synthetic,created_at,archived_at&order=created_at.desc&limit=50'),
    db(env, 'creator_studio_project_members?select=project_id,user_id,role,granted_at,revoked_at&order=granted_at.asc&limit=500'),
    /* metadata only: the owner never gets a playback link here, only what is needed to act on a withdrawal request */
    db(env, 'creator_studio_takes?select=id,project_id,label,status,created_by,created_at,withdrawn_at&order=created_at.desc&limit=200'),
  ]);
  return { ok: true, bindings, projects, members, takes };
}
async function adminAudit(env) {
  const org = await houseOrgId(env);
  if (!org) return { ok: true, rows: [] };
  const rows = await db(env, `control_audit?org_id=eq.${q(org)}&capability=eq.hq.stations&select=id,event,actor_user_id,resource_type,resource_id,detail,at&order=at.desc&limit=100`);
  return { ok: true, rows };
}
async function createProject(request, env, owner) {
  const body = await readJson(request);
  const title = text(body.title, 'title', 3, 120);
  const project = one(await db(env, 'creator_studio_projects', { method: 'POST', prefer: 'return=representation', body: { title, synthetic: body.synthetic === true, created_by: owner.id } }));
  await db(env, 'creator_studio_project_members', { method: 'POST', body: { project_id: project.id, user_id: owner.id, role: 'owner', granted_by: owner.id } });
  const audited = await audit(env, owner, 'hq.studio.project_created', 'creator_studio_project', project.id, { title, synthetic: project.synthetic });
  return { ok: true, project, audit: audited };
}
async function grantMember(request, env, owner, projectId) {
  const body = await readJson(request);
  const userId = uuid(body.user_id, 'user_id');
  const project = one(await db(env, `creator_studio_projects?id=eq.${q(projectId)}&select=id&limit=1`));
  if (!project) throw bad('No such project', 404);
  const existing = one(await db(env, `creator_studio_project_members?project_id=eq.${q(projectId)}&user_id=eq.${q(userId)}&select=role,revoked_at&limit=1`));
  if (existing) {
    await db(env, `creator_studio_project_members?project_id=eq.${q(projectId)}&user_id=eq.${q(userId)}`, { method: 'PATCH', body: { revoked_at: null, revoked_by: null, granted_by: owner.id, granted_at: new Date().toISOString() } });
  } else {
    await db(env, 'creator_studio_project_members', { method: 'POST', body: { project_id: projectId, user_id: userId, role: 'participant', granted_by: owner.id } });
  }
  const audited = await audit(env, owner, 'hq.studio.member_granted', 'creator_studio_project', projectId, { user_id: userId, regranted: Boolean(existing) });
  return { ok: true, audit: audited };
}
async function revokeMember(env, owner, projectId, userId) {
  const row = one(await db(env, `creator_studio_project_members?project_id=eq.${q(projectId)}&user_id=eq.${q(userId)}&select=role,revoked_at&limit=1`));
  if (!row) throw bad('That account is not a member', 404);
  if (row.role === 'owner' && userId === owner.id) throw bad('The project owner cannot revoke themselves here', 409);
  if (!row.revoked_at) {
    await db(env, `creator_studio_project_members?project_id=eq.${q(projectId)}&user_id=eq.${q(userId)}`, { method: 'PATCH', body: { revoked_at: new Date().toISOString(), revoked_by: owner.id } });
  }
  const audited = await audit(env, owner, 'hq.studio.member_revoked', 'creator_studio_project', projectId, { user_id: userId });
  return { ok: true, audit: audited };
}
async function ownerWithdrawTake(request, env, owner, projectId, takeId) {
  const row = one(await db(env, `creator_studio_takes?id=eq.${q(takeId)}&project_id=eq.${q(projectId)}&select=id,project_id,status,created_by&limit=1`));
  if (!row) throw bad('No such take in this project', 404);
  const reason = await withdrawReason(request, true);
  return markWithdrawn(env, owner, row, reason, 'owner_on_request');
}
async function createExercise(request, env, owner) {
  const body = await readJson(request);
  requireSynthetic(body);
  const cohortId = uuid(body.cohort_id, 'cohort_id');
  const cohort = one(await db(env, `action_cohorts?id=eq.${q(cohortId)}&select=id,status&limit=1`));
  if (!cohort || cohort.status !== 'active') throw bad('Choose an active cohort', 409);
  const reg = learningRegistry();
  const pack = reg.packs.get(EXERCISE_PACK);
  const scenario = pack?.scenarios.get(EXERCISE_SCENARIO);
  if (!scenario) throw bad('The exercise scenario is not bundled', 503);
  const title = `[SYNTHETIC] ${text(body.title || scenario.title, 'title', 3, 180)}`;
  const exercise = one(await db(env, 'learning_hseep_exercises', {
    method: 'POST', prefer: 'return=representation',
    body: { created_by: owner.id, title, exercise_type: 'tabletop', pack_id: EXERCISE_PACK, pack_version: pack.pack_version, scenario_id: EXERCISE_SCENARIO, mode: 'SIMULATION', status: 'planned', objectives: scenario.objectives, core_capabilities: scenario.core_capabilities },
  }));
  const audited = await audit(env, owner, 'hq.exercise.created', 'hseep_exercise', exercise.id, { cohort_id: cohortId, scenario_id: EXERCISE_SCENARIO, synthetic: true });
  return { ok: true, exercise: { id: exercise.id, title }, audit: audited };
}
async function bindStation(request, env, owner, stationId) {
  const station = stationById(stationId);
  if (!station) throw bad('There is no station with that ID', 404);
  if (station.wiring.state !== 'wired') throw bad('This station is not wired to an app; it cannot be bound', 409);
  const body = await readJson(request);
  const targetId = uuid(body.target_id, 'target_id');
  const kind = station.wiring.kind;
  let cohortId = null;
  let synthetic = false;
  if (kind === 'creator_studio_project') {
    const p = one(await db(env, `creator_studio_projects?id=eq.${q(targetId)}&select=id,synthetic&limit=1`));
    if (!p) throw bad('No such Creator Studio project', 404);
    synthetic = p.synthetic;
  } else {
    requireSynthetic(body);
    cohortId = uuid(body.cohort_id, 'cohort_id');
    const e = one(await db(env, `learning_hseep_exercises?id=eq.${q(targetId)}&select=id,mode&limit=1`));
    if (!e || e.mode !== 'SIMULATION') throw bad('No such synthetic exercise', 404);
    synthetic = true;
  }
  const enabled = body.enabled !== false;
  const row = { station_id: stationId, target_kind: kind, target_id: targetId, cohort_id: cohortId, synthetic, enabled, bound_by: owner.id, updated_at: new Date().toISOString() };
  await db(env, 'hq_station_bindings?on_conflict=station_id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: row });
  const audited = await audit(env, owner, enabled ? 'hq.station.bound' : 'hq.station.disabled', 'hq_station', stationId, { target_kind: kind, target_id: targetId, cohort_id: cohortId });
  return { ok: true, binding: row, audit: audited };
}

/* ---------- routing ---------- */
function notAllowed() { throw bad('Method not allowed', 405); }
async function route(request, env, options, path) {
  const m = request.method;
  const rest = path.slice(HQ_PATH.length).split('/').filter(Boolean);

  if (rest[0] === 'stations' && rest.length === 1) {
    if (m !== 'GET') notAllowed();
    /* A signed-in caller (the owner after a bind, a member after a grant) always gets the current state; a guest may
       be served from a 30-second cache. The directory carries no private data either way. */
    const authed = Boolean(request.headers.get('authorization'));
    return { body: await publicDirectory(env), cache: authed ? 'private, no-store' : 'public, max-age=30', vary: 'Authorization' };
  }
  if (rest[0] === 'stations' && rest.length >= 2) {
    const stationId = rest[1];
    if (!STATION_ID.test(stationId)) throw bad('There is no station with that ID', 404, { state: 'unknown' });
    const ctx = await resolve(request, env, options, stationId);
    const action = rest.slice(2);
    if (!action.length) {
      if (m !== 'GET') notAllowed();
      const view = ctx.station.wiring.kind === 'creator_studio_project' ? await studioView(env, ctx) : await exerciseView(env, ctx);
      return { body: { ok: true, station: { id: ctx.station.id, floor: ctx.station.floor, floor_title: FLOORS.get(ctx.station.floor)?.title, activity: ctx.station.activity, wiring: 'live', route: ctx.station.wiring.route, interior: ctx.station.interior || null }, view } };
    }
    if (m !== 'POST') notAllowed();
    const kind = ctx.station.wiring.kind;
    const step = ctx.station.wiring.step;
    if (kind === 'creator_studio_project' && action[0] === 'takes') {
      if (action.length === 3 && action[2] === 'play') return { body: await playTake(env, ctx, action[1]) };
      if (listenOnly(ctx.station)) throw bad('This station plays takes back; record and withdraw at the recording room', 409, { state: 'listen_only' });
      if (action.length === 1) return { body: await createTake(request, env, ctx) };
      if (action.length === 3 && action[2] === 'finalize') return { body: await finalizeTake(env, ctx, action[1]) };
      if (action.length === 3 && action[2] === 'withdraw') return { body: await withdrawTake(request, env, ctx, action[1]) };
    }
    if (kind === 'hseep_exercise' && action.length === 1) {
      if (step === 'checkin' && action[0] === 'checkin') return { body: await checkin(request, env, ctx) };
      if (step === 'evidence' && action[0] === 'evidence') return { body: await submitEvidence(request, env, ctx) };
      if (step === 'evidence' && action[0] === 'review') return { body: await reviewEvidence(request, env, ctx) };
      if (step === 'debrief' && action[0] === 'debrief') return { body: await debrief(request, env, ctx) };
    }
    throw bad('This station has no such action', 404);
  }
  if (rest[0] === 'admin') {
    const owner = await houseOwner(request, env, options);
    if (rest[1] === 'state' && rest.length === 2) { if (m !== 'GET') notAllowed(); return { body: await adminState(env) }; }
    if (rest[1] === 'audit' && rest.length === 2) { if (m !== 'GET') notAllowed(); return { body: await adminAudit(env) }; }
    if (m !== 'POST') notAllowed();
    if (rest[1] === 'projects' && rest.length === 2) return { body: await createProject(request, env, owner) };
    if (rest[1] === 'projects' && rest[3] === 'members' && rest.length === 4) return { body: await grantMember(request, env, owner, uuid(rest[2], 'project id')) };
    if (rest[1] === 'projects' && rest[3] === 'members' && rest[5] === 'revoke' && rest.length === 6) return { body: await revokeMember(env, owner, uuid(rest[2], 'project id'), uuid(rest[4], 'user id')) };
    if (rest[1] === 'projects' && rest[3] === 'takes' && rest[5] === 'withdraw' && rest.length === 6) return { body: await ownerWithdrawTake(request, env, owner, uuid(rest[2], 'project id'), uuid(rest[4], 'take id')) };
    if (rest[1] === 'exercises' && rest.length === 2) return { body: await createExercise(request, env, owner) };
    if (rest[1] === 'stations' && rest[3] === 'binding' && rest.length === 4) {
      if (!STATION_ID.test(rest[2])) throw bad('There is no station with that ID', 404);
      return { body: await bindStation(request, env, owner, rest[2]) };
    }
  }
  throw bad('HQ route not found', 404);
}

export async function handleHq(request, env, options = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (path !== HQ_PATH && !path.startsWith(`${HQ_PATH}/`)) return null;
  const withCache = (res, cache = 'private, no-store') => { res.headers.set('cache-control', cache); return res; };
  try {
    if (typeof options.authUser !== 'function' || typeof options.requireHouseOwner !== 'function') {
      return withCache(fail(request, env, 'Authorization is unavailable', 503));
    }
    const isDirectory = path === `${HQ_PATH}/stations`;
    if (!isDirectory && (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)) {
      return withCache(fail(request, env, 'HQ stations are not configured', 503, { state: 'not_provisioned' }));
    }
    const out = await route(request, env, options, path);
    const res = withCache(reply(request, env, out.body), out.cache);
    if (out.vary) res.headers.append('vary', out.vary);
    return res;
  } catch (error) {
    const status = Number(error.status) || 500;
    const known = [400, 401, 403, 404, 405, 409, 410, 413, 502, 503].includes(status);
    return withCache(fail(request, env, known ? error.message : 'HQ stations are unavailable right now', known ? status : 503, error.extra));
  }
}
