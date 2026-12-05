/* CREATOR STUDIO DAW — one private project, many views, on the existing /v1/hq routes.

   Contract: docs/design/equity-uprise-building/CREATOR-STUDIO-DAW.md. The project, its members and its consented
   takes are the HQ stations records (supabase/pending/20261128190000_…); the DAW adds versioned sessions, assets
   (beats, stems, masters, artwork), timestamped review notes, credits and release requests
   (supabase/pending/20261129180000_creator_studio_daw_v1.sql). Every call is decided here against the project's own
   membership (studioMembership): the Floor 4 vocal rig, the edit desk, the listening seating, the archive and Creator
   Studio itself all reach the same project through the same check. Recordings and assets stay in private buckets
   behind short-lived signed links; editing never touches an original take (clips reference takes by id).

   GET  /v1/hq/studio/projects                                 my projects (active memberships)
   GET  /v1/hq/studio/projects/:id                             the project: latest session, versions, takes, assets, notes, credits, releases
   GET  /v1/hq/studio/projects/:id/sessions/:version           an earlier session version
   POST /v1/hq/studio/projects/:id/session                     save { base_version, session, note } as the next version
   POST /v1/hq/studio/projects/:id/takes                       consent + a signed upload (the booth's take path)
   POST /v1/hq/studio/projects/:id/takes/:take/finalize | play | withdraw
   POST /v1/hq/studio/projects/:id/takes/:take/release-consent           the recorder agrees a master with this take may be released
   POST /v1/hq/studio/projects/:id/takes/:take/release-consent/withdraw  the recorder withdraws that agreement (final)
   POST /v1/hq/studio/projects/:id/assets                      { kind, label, content_type, byte_size } → signed upload
   POST /v1/hq/studio/projects/:id/assets/:asset/finalize | play
   POST /v1/hq/studio/projects/:id/notes                       { asset_id | session_version, at_ms, body }
   POST /v1/hq/studio/projects/:id/credits                     { credits: [{ name, role }] } (replaces the list)
   POST /v1/hq/studio/projects/:id/artwork                     { asset_id } of a ready artwork asset
   POST /v1/hq/studio/projects/:id/release-requests            { master_asset_id, title }
   GET  /v1/hq/studio/releases                                 public: published releases (the Release Wall)
   GET  /v1/hq/studio/release-control                          house owner: release requests across projects
   POST /v1/hq/studio/release-control/:request/decide          house owner: { decision: approved | declined, note } */
import { bad, q, uuid, text, readJson, sha256Hex, shortRef, serviceHeaders, db, one, audit, signedIn } from './common.js';
import { studioMembership, consent, createTake, finalizeTake, playTake, withdrawTake } from './stations.js';

export const ASSET_BUCKET = 'creator-studio-assets';
const ASSET_TYPES = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const KINDS = new Set(['beat', 'stem', 'master', 'artwork']);
const ROLES = new Set(['artist', 'featured', 'producer', 'writer', 'engineer', 'mixing', 'mastering', 'artwork', 'other']);
const MAX_ASSET = 100 * 1024 * 1024;
const SESSION_LIMITS = { tracks: 64, clips: 2000, patterns: 64, bytes: 900 * 1024 };
const STUDIO = { id: 'creator-studio' };

/* Release consent (owner decision 2026-11-29). The booth's take consent (hq-booth-test-take-v1) covers a private test
   take that is never published. Releasing a master needs, for every take it was rendered from, the separate consent
   of the person who recorded that take. Draft wording: the owner may revise it, which means a new version. */
export const RELEASE_CONSENT_VERSION = 'hq-studio-release-v1';
export const RELEASE_CONSENT_STATEMENT = 'I agree that a master that includes this take may be released publicly through McCluster Music, '
  + 'credited as listed in this project, once the project owner approves the release. '
  + 'I can withdraw this agreement at any time; that stops any new release of a master containing this take, '
  + 'but it cannot recall copies of a song that was already published.';
export async function releaseConsent() {
  return { version: RELEASE_CONSENT_VERSION, statement: RELEASE_CONSENT_STATEMENT, sha256: await sha256Hex(RELEASE_CONSENT_STATEMENT) };
}

/* ---------- access ---------- */
async function member(request, env, options, projectId) {
  const user = await signedIn(request, env, options);
  const access = await studioMembership(env, uuid(projectId, 'project id'), user.id);
  return { user, station: STUDIO, ...access };
}

/* ---------- the session model's shape (the client owns the detail; the server holds the limits) ---------- */
export function validSession(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) throw bad('session must be an object');
  const tracks = Array.isArray(session.tracks) ? session.tracks : null;
  const clips = Array.isArray(session.clips) ? session.clips : null;
  if (!tracks || !clips) throw bad('session needs tracks and clips');
  if (tracks.length > SESSION_LIMITS.tracks || clips.length > SESSION_LIMITS.clips) throw bad('session is too large');
  if (Array.isArray(session.patterns) && session.patterns.length > SESSION_LIMITS.patterns) throw bad('too many patterns');
  const tempo = Number(session.tempo);
  if (!(tempo >= 40 && tempo <= 240)) throw bad('tempo must be 40–240 BPM');
  const ids = new Set(tracks.map((t) => String(t?.id || '')));
  for (const c of clips) {
    if (!c || !ids.has(String(c.trackId))) throw bad('every clip must sit on a track of this session');
    if (c.source && c.source.takeId && !/^[0-9a-f-]{36}$/i.test(c.source.takeId)) throw bad('clip take ids are UUIDs');
    if (c.source && c.source.assetId && !/^[0-9a-f-]{36}$/i.test(c.source.assetId)) throw bad('clip asset ids are UUIDs');
  }
  const json = JSON.stringify(session);
  if (json.length > SESSION_LIMITS.bytes) throw bad('session is too large', 413);
  return json;
}

/* ---------- project view ---------- */
async function projectList(request, env, options) {
  const user = await signedIn(request, env, options);
  const rows = (await db(env, `creator_studio_project_members?user_id=eq.${q(user.id)}&revoked_at=is.null&select=project_id,role&limit=100`)) || [];
  const ids = rows.map((r) => r.project_id);
  const projects = ids.length ? ((await db(env, `creator_studio_projects?id=in.(${ids.map(q).join(',')})&archived_at=is.null&select=id,title,synthetic,created_at&order=created_at.desc`)) || []) : [];
  return { ok: true, projects: projects.map((p) => ({ ...p, role: rows.find((r) => r.project_id === p.id)?.role })) };
}
async function createProject(request, env, options) {
  const user = await signedIn(request, env, options);
  const body = await readJson(request);
  const title = text(body.title, 'Project title', 3, 120);
  const id = crypto.randomUUID();
  const row = one(await db(env, 'creator_studio_projects', {
    method: 'POST',
    prefer: 'return=representation',
    body: { id, title, visibility: 'private', synthetic: false, created_by: user.id }
  }));
  await db(env, 'creator_studio_project_members', {
    method: 'POST',
    body: { project_id: id, user_id: user.id, role: 'owner', granted_by: user.id }
  });
  const audited = await audit(env, user, 'studio.project.created', 'creator_studio_project', id, { title });
  return {
    ok: true,
    project: { id, title, synthetic: false, created_at: row?.created_at || new Date().toISOString(), role: 'owner' },
    audit: audited
  };
}
async function latestSession(env, projectId) {
  return one(await db(env, `creator_studio_sessions?project_id=eq.${q(projectId)}&select=version,session,saved_at,saved_by,note&order=version.desc&limit=1`));
}
export async function projectView(env, ctx) {
  const pid = ctx.project.id;
  const [latest, versions, takes, assets, notes, credits, releases, proj] = await Promise.all([
    latestSession(env, pid),
    db(env, `creator_studio_sessions?project_id=eq.${q(pid)}&select=version,saved_at,saved_by,note&order=version.desc&limit=50`),
    db(env, `creator_studio_takes?project_id=eq.${q(pid)}&status=in.(ready,withdrawn)&select=id,label,status,created_by,created_at,duration_ms,byte_size,content_type,consent_version&order=created_at.asc&limit=200`),
    db(env, `creator_studio_assets?project_id=eq.${q(pid)}&status=eq.ready&select=id,kind,label,version,content_type,byte_size,sha256,duration_ms,session_version,source_take_ids,created_by,created_at&order=created_at.desc&limit=200`),
    db(env, `creator_studio_review_notes?project_id=eq.${q(pid)}&select=id,asset_id,session_version,at_ms,body,author_id,created_at&order=at_ms.asc&limit=500`),
    db(env, `creator_studio_credits?project_id=eq.${q(pid)}&select=position,name,role&order=position.asc`),
    db(env, `creator_studio_release_requests?project_id=eq.${q(pid)}&select=id,master_asset_id,title,status,requested_at,decided_at,decision_note,creator_track_id&order=requested_at.desc&limit=20`),
    db(env, `creator_studio_projects?id=eq.${q(pid)}&select=artwork_asset_id&limit=1`),
  ]);
  const consents = (await db(env, `creator_studio_take_release_consents?project_id=eq.${q(pid)}&select=take_id,withdrawn_at&limit=500`)) || [];
  const releaseState = (id) => { const c = consents.find((r) => r.take_id === id); return c ? (c.withdrawn_at ? 'withdrawn' : 'given') : null; };
  return {
    kind: 'creator_studio_daw',
    project: { id: pid, title: ctx.project.title, synthetic: ctx.project.synthetic, artwork_asset_id: one(proj)?.artwork_asset_id || null },
    role: ctx.role,
    me: shortRef(ctx.user.id),
    consent: await consent(),
    release_consent: await releaseConsent(),
    session: latest ? { version: latest.version, saved_at: latest.saved_at, saved_by_me: latest.saved_by === ctx.user.id, data: latest.session } : null,
    versions: (versions || []).map((v) => ({ version: v.version, saved_at: v.saved_at, note: v.note, by_me: v.saved_by === ctx.user.id })),
    /* a withdrawn take is listed only to the person who recorded it, never playable */
    takes: (takes || []).filter((t) => t.status === 'ready' || t.created_by === ctx.user.id).map((t) => ({ ...t, created_by: undefined, mine: t.created_by === ctx.user.id, release_consent: releaseState(t.id) })),
    assets: (assets || []).map((a) => ({ ...a, created_by: undefined, mine: a.created_by === ctx.user.id })),
    notes: (notes || []).map((n) => ({ ...n, author_id: undefined, author: shortRef(n.author_id), mine: n.author_id === ctx.user.id })),
    credits: credits || [],
    releases: releases || [],
  };
}
async function sessionVersion(env, ctx, version) {
  const v = Number(version);
  if (!Number.isInteger(v) || v < 1) throw bad('version must be a positive integer');
  const row = one(await db(env, `creator_studio_sessions?project_id=eq.${q(ctx.project.id)}&version=eq.${v}&select=version,session,saved_at,note&limit=1`));
  if (!row) throw bad('No such session version', 404);
  return { ok: true, session: { version: row.version, saved_at: row.saved_at, note: row.note, data: row.session } };
}
async function saveSession(request, env, ctx) {
  const body = await readJson(request);
  const json = validSession(body.session);
  const base = body.base_version == null ? 0 : Number(body.base_version);
  if (!Number.isInteger(base) || base < 0) throw bad('base_version must be the version you opened (0 for a new project)');
  const latest = await latestSession(env, ctx.project.id);
  const current = latest ? latest.version : 0;
  /* optimistic: two editors never silently overwrite each other; the loser reloads the newer version */
  if (base !== current) throw bad(`This project was saved again (version ${current}) since you opened version ${base}`, 409, { state: 'stale_session', latest_version: current });
  const note = body.note ? text(body.note, 'note', 1, 200) : null;
  const sha = await sha256Hex(json);
  await db(env, 'creator_studio_sessions', { method: 'POST', body: { project_id: ctx.project.id, version: current + 1, session: JSON.parse(json), session_sha256: sha, note, saved_by: ctx.user.id } });
  const audited = await audit(env, ctx.user, 'studio.session.saved', 'creator_studio_project', ctx.project.id, { version: current + 1, sha256: sha, tracks: body.session.tracks.length, clips: body.session.clips.length });
  return { ok: true, version: current + 1, sha256: sha, audit: audited };
}

/* ---------- assets: beats, stems, masters, artwork ---------- */
async function createAsset(request, env, ctx) {
  const body = await readJson(request);
  const kind = String(body.kind || '');
  if (!KINDS.has(kind)) throw bad('kind must be beat, stem, master or artwork');
  const type = String(body.content_type || '').toLowerCase().split(';')[0].trim();
  const ext = ASSET_TYPES[type];
  if (!ext) throw bad('Upload WAV, MP3, M4A, Ogg or WebM audio, or a PNG, JPEG or WebP image');
  const isImage = type.startsWith('image/');
  if ((kind === 'artwork') !== isImage) throw bad(kind === 'artwork' ? 'Artwork must be an image' : 'Beats, stems and masters must be audio');
  const size = Number(body.byte_size);
  if (!(Number.isInteger(size) && size > 0)) throw bad('byte_size is required');
  if (size > MAX_ASSET) throw bad('A project file is limited to 100 MB', 413);
  const label = text(body.label || kind, 'label', 1, 120);
  const duration = body.duration_ms == null ? null : Math.round(Number(body.duration_ms));
  /* a mix names the takes it was rendered from, so its release can be checked against their recorders' consent */
  let sources = [];
  if (body.source_take_ids != null) {
    if (!['master', 'stem'].includes(kind) || !Array.isArray(body.source_take_ids) || body.source_take_ids.length > 200) throw bad('source_take_ids is a list of up to 200 take ids, for a master or stem');
    sources = [...new Set(body.source_take_ids.map((id) => uuid(id, 'source take id')))];
    if (sources.length) {
      const ready = (await db(env, `creator_studio_takes?project_id=eq.${q(ctx.project.id)}&id=in.(${sources.map(q).join(',')})&status=eq.ready&select=id`)) || [];
      if (ready.length !== sources.length) throw bad('A take in this mix is not a ready take of this project (it may have been withdrawn)', 409, { state: 'source_take_unavailable' });
    }
  }
  const prior = one(await db(env, `creator_studio_assets?project_id=eq.${q(ctx.project.id)}&kind=eq.${q(kind)}&label=eq.${q(label)}&select=version&order=version.desc&limit=1`));
  const id = crypto.randomUUID();
  const path = `${ctx.project.id}/${id}.${ext}`;
  const canonicalType = ext === 'wav' ? 'audio/wav' : type;
  await db(env, 'creator_studio_assets', { method: 'POST', body: { id, project_id: ctx.project.id, kind, label, version: (prior?.version || 0) + 1, storage_path: path, content_type: canonicalType, byte_size: size, duration_ms: Number.isFinite(duration) ? duration : null, session_version: body.session_version == null ? null : Number(body.session_version), source_take_ids: sources, created_by: ctx.user.id } });
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/upload/sign/${ASSET_BUCKET}/${path}`, { method: 'POST', headers: serviceHeaders(env), signal: AbortSignal.timeout(12_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) throw bad('Could not prepare the upload', 502);
  const audited = await audit(env, ctx.user, 'studio.asset.started', 'creator_studio_asset', id, { project_id: ctx.project.id, kind, label, content_type: canonicalType, byte_size: size });
  return { ok: true, asset: { id, kind, label, version: (prior?.version || 0) + 1, status: 'pending' }, upload: { url: `${env.SUPABASE_URL}/storage/v1${data.url}`, method: 'PUT', content_type: canonicalType, max_bytes: MAX_ASSET }, audit: audited };
}
async function assetRow(env, ctx, assetId) {
  const row = one(await db(env, `creator_studio_assets?id=eq.${q(uuid(assetId, 'asset id'))}&project_id=eq.${q(ctx.project.id)}&select=*&limit=1`));
  if (!row) throw bad('No such file in this project', 404);
  return row;
}
async function finalizeAsset(request, env, ctx, assetId) {
  const body = await readJson(request).catch(() => ({}));
  const row = await assetRow(env, ctx, assetId);
  if (row.status === 'ready') return { ok: true, asset: { id: row.id, status: 'ready' } };
  if (row.created_by !== ctx.user.id) throw bad('Only the person who uploaded a file finishes it', 403);
  const [folder, name] = row.storage_path.split('/');
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/list/${ASSET_BUCKET}`, { method: 'POST', headers: serviceHeaders(env), body: JSON.stringify({ prefix: folder, search: name, limit: 1 }), signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw bad('Could not check the upload', 503);
  const listed = (await res.json().catch(() => [])).find((r) => r?.name === name);
  if (!listed) throw bad('The file has not finished uploading', 409, { state: 'upload_missing' });
  const size = Number(listed.metadata?.size || row.byte_size);
  if (!(size > 0 && size <= MAX_ASSET)) throw bad('The upload is empty or too large', 409);
  const sha = body && /^[0-9a-f]{64}$/.test(String(body.sha256 || '')) ? body.sha256 : null;
  await db(env, `creator_studio_assets?id=eq.${q(row.id)}&status=eq.pending`, { method: 'PATCH', body: { status: 'ready', finalized_at: new Date().toISOString(), byte_size: size, sha256: sha } });
  const audited = await audit(env, ctx.user, 'studio.asset.saved', 'creator_studio_asset', row.id, { project_id: ctx.project.id, kind: row.kind, version: row.version, byte_size: size, sha256: sha });
  return { ok: true, asset: { id: row.id, status: 'ready', kind: row.kind, version: row.version }, audit: audited };
}
async function playAsset(env, ctx, assetId) {
  const row = await assetRow(env, ctx, assetId);
  if (row.status !== 'ready') throw bad('This file is not finished', 409);
  const res = await fetch(`${env.SUPABASE_URL}/storage/v1/object/sign/${ASSET_BUCKET}/${row.storage_path}`, { method: 'POST', headers: serviceHeaders(env), body: JSON.stringify({ expiresIn: 300 }), signal: AbortSignal.timeout(12_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.signedURL) throw bad('Could not prepare the file', 502);
  return { ok: true, url: `${env.SUPABASE_URL}/storage/v1${data.signedURL}`, expires_in: 300, content_type: row.content_type };
}

/* ---------- review notes, credits, artwork ---------- */
async function addNote(request, env, ctx) {
  const body = await readJson(request);
  const at = Math.round(Number(body.at_ms));
  if (!(at >= 0 && at <= 3600000)) throw bad('at_ms must be a time in the mix');
  let assetId = null; let version = null;
  if (body.asset_id) { const a = await assetRow(env, ctx, body.asset_id); if (a.status !== 'ready' || !['master', 'stem'].includes(a.kind)) throw bad('Notes go on a finished mix or stem'); assetId = a.id; }
  else if (body.session_version != null) { version = Number(body.session_version); if (!Number.isInteger(version) || version < 1) throw bad('session_version must be a saved version'); }
  else throw bad('Name the mix (asset_id) or the session version the note is about');
  const row = one(await db(env, 'creator_studio_review_notes', { method: 'POST', prefer: 'return=representation', body: { project_id: ctx.project.id, asset_id: assetId, session_version: version, at_ms: at, body: text(body.body, 'note', 1, 2000), author_id: ctx.user.id } }));
  const audited = await audit(env, ctx.user, 'studio.note.added', 'creator_studio_project', ctx.project.id, { note_id: row?.id, at_ms: at });
  return { ok: true, note: { id: row?.id, at_ms: at }, audit: audited };
}
async function setCredits(request, env, ctx) {
  const body = await readJson(request);
  if (!Array.isArray(body.credits) || body.credits.length > 40) throw bad('credits must be a list of up to 40');
  const rows = body.credits.map((c, i) => {
    const role = String(c?.role || '');
    if (!ROLES.has(role)) throw bad(`credit ${i + 1}: role must be one of ${[...ROLES].join(', ')}`);
    return { project_id: ctx.project.id, position: i + 1, name: text(c?.name, `credit ${i + 1} name`, 1, 120), role, updated_by: ctx.user.id };
  });
  await db(env, `creator_studio_credits?project_id=eq.${q(ctx.project.id)}`, { method: 'DELETE' });
  if (rows.length) await db(env, 'creator_studio_credits', { method: 'POST', body: rows });
  const audited = await audit(env, ctx.user, 'studio.credits.set', 'creator_studio_project', ctx.project.id, { count: rows.length });
  return { ok: true, credits: rows.length, audit: audited };
}
async function setArtwork(request, env, ctx) {
  const body = await readJson(request);
  const a = await assetRow(env, ctx, body.asset_id);
  if (a.kind !== 'artwork' || a.status !== 'ready') throw bad('Choose a finished artwork upload');
  await db(env, `creator_studio_projects?id=eq.${q(ctx.project.id)}`, { method: 'PATCH', body: { artwork_asset_id: a.id } });
  const audited = await audit(env, ctx.user, 'studio.artwork.set', 'creator_studio_project', ctx.project.id, { asset_id: a.id, version: a.version });
  return { ok: true, audit: audited };
}

/* ---------- release consent ---------- */
async function takeOfProject(env, ctx, takeId) {
  const row = one(await db(env, `creator_studio_takes?id=eq.${q(uuid(takeId, 'take id'))}&project_id=eq.${q(ctx.project.id)}&select=id,label,status,created_by&limit=1`));
  if (!row) throw bad('No such take in this project', 404);
  return row;
}
async function giveReleaseConsent(request, env, ctx, takeId) {
  const body = await readJson(request);
  const take = await takeOfProject(env, ctx, takeId);
  if (take.created_by !== ctx.user.id) throw bad('Only the person who recorded a take can agree to its release', 403);
  if (take.status !== 'ready') throw bad('This take is not available', 409, { state: take.status });
  const c = await releaseConsent();
  if (body.accepted !== true || body.version !== c.version || body.sha256 !== c.sha256) throw bad('Read and accept the current release statement', 400, { state: 'release_consent_required', release_consent: c });
  const prior = one(await db(env, `creator_studio_take_release_consents?take_id=eq.${q(take.id)}&select=withdrawn_at&limit=1`));
  if (prior && prior.withdrawn_at) throw bad('You withdrew release consent for this take; that is final', 409, { state: 'release_consent_withdrawn' });
  if (prior) return { ok: true, already: true, release_consent: 'given' };
  await db(env, 'creator_studio_take_release_consents', { method: 'POST', body: { take_id: take.id, project_id: ctx.project.id, user_id: ctx.user.id, consent_version: c.version, consent_statement_sha256: c.sha256 } });
  const audited = await audit(env, ctx.user, 'studio.release_consent.given', 'creator_studio_take', take.id, { project_id: ctx.project.id, version: c.version });
  return { ok: true, release_consent: 'given', audit: audited };
}
async function withdrawReleaseConsent(env, ctx, takeId) {
  const take = await takeOfProject(env, ctx, takeId);
  if (take.created_by !== ctx.user.id) throw bad('Only the person who recorded a take can withdraw its release consent', 403);
  const prior = one(await db(env, `creator_studio_take_release_consents?take_id=eq.${q(take.id)}&select=withdrawn_at&limit=1`));
  if (!prior) throw bad('There is no release consent to withdraw', 404);
  if (prior.withdrawn_at) return { ok: true, already: true, release_consent: 'withdrawn' };
  await db(env, `creator_studio_take_release_consents?take_id=eq.${q(take.id)}&withdrawn_at=is.null`, { method: 'PATCH', body: { withdrawn_at: new Date().toISOString() } });
  const audited = await audit(env, ctx.user, 'studio.release_consent.withdrawn', 'creator_studio_take', take.id, { project_id: ctx.project.id });
  return { ok: true, release_consent: 'withdrawn', audit: audited };
}
/* What stands between a master and its release: every take it was rendered from must still be ready and carry its
   recorder's release consent. Checked when a member asks and again when the owner approves. */
export async function releaseBlockers(env, projectId, master) {
  const ids = Array.isArray(master.source_take_ids) ? master.source_take_ids : [];
  if (!ids.length) return [];
  const [takes, consents] = await Promise.all([
    db(env, `creator_studio_takes?project_id=eq.${q(projectId)}&id=in.(${ids.map(q).join(',')})&select=id,label,status`),
    db(env, `creator_studio_take_release_consents?take_id=in.(${ids.map(q).join(',')})&select=take_id,withdrawn_at`),
  ]);
  return ids.map((id) => {
    const t = (takes || []).find((x) => x.id === id);
    const c = (consents || []).find((x) => x.take_id === id);
    const reason = !t ? 'take_missing' : t.status !== 'ready' ? 'take_withdrawn' : !c ? 'release_consent_missing' : c.withdrawn_at ? 'release_consent_withdrawn' : null;
    return reason ? { take_id: id, label: t ? t.label : null, reason } : null;
  }).filter(Boolean);
}

/* ---------- releases ---------- */
async function requestRelease(request, env, ctx) {
  const body = await readJson(request);
  const a = await assetRow(env, ctx, body.master_asset_id);
  if (a.kind !== 'master' || a.status !== 'ready') throw bad('A release needs a finished master');
  const blockers = await releaseBlockers(env, ctx.project.id, a);
  if (blockers.length) throw bad('Everyone who recorded a take in this master has to agree to its release first', 409, { state: 'release_consent_missing', blockers });
  const open = one(await db(env, `creator_studio_release_requests?project_id=eq.${q(ctx.project.id)}&status=eq.requested&select=id&limit=1`));
  if (open) throw bad('This project already has a release request waiting for the owner', 409, { state: 'pending_request' });
  const row = one(await db(env, 'creator_studio_release_requests', { method: 'POST', prefer: 'return=representation', body: { project_id: ctx.project.id, master_asset_id: a.id, title: text(body.title, 'title', 1, 200), requested_by: ctx.user.id } }));
  const audited = await audit(env, ctx.user, 'studio.release.requested', 'creator_studio_project', ctx.project.id, { request_id: row?.id, master_asset_id: a.id, master_version: a.version });
  return { ok: true, request: { id: row?.id, status: 'requested' }, audit: audited };
}
/* The Release Wall: what is published. It reads the live catalog's public rows only (creator_tracks with status
   published, the same rows Music lists), never a project's private files. */
export async function releasesView(env) {
  let tracks = [];
  try {
    tracks = (await db(env, 'creator_tracks?status=eq.published&select=id,title,artist,poster_url,published_at,slug,genre&order=published_at.desc&limit=60')) || [];
  } catch { tracks = []; }
  return { kind: 'music_catalog', catalog: { route: '/listen.html', creator_releases: tracks } };
}
async function releaseControl(env) {
  const rows = (await db(env, 'creator_studio_release_requests?select=id,project_id,master_asset_id,title,status,requested_at,decided_at,decision_note,creator_track_id&order=requested_at.desc&limit=100')) || [];
  const pids = [...new Set(rows.map((r) => r.project_id))];
  const projects = pids.length ? ((await db(env, `creator_studio_projects?id=in.(${pids.map(q).join(',')})&select=id,title`)) || []) : [];
  const open = rows.filter((r) => r.status === 'requested');
  const masters = open.length ? ((await db(env, `creator_studio_assets?id=in.(${open.map((r) => q(r.master_asset_id)).join(',')})&select=id,source_take_ids`)) || []) : [];
  const blocked = new Map();
  for (const r of open) { const m = masters.find((x) => x.id === r.master_asset_id); blocked.set(r.id, m ? await releaseBlockers(env, r.project_id, m) : [{ reason: 'master_missing' }]); }
  return { kind: 'release_control', requests: rows.map((r) => ({ ...r, project_title: projects.find((p) => p.id === r.project_id)?.title || null, blockers: blocked.get(r.id) || [] })), publish_route: '/music-admin.html' };
}
async function decideRelease(request, env, owner, requestId) {
  const body = await readJson(request);
  const decision = String(body.decision || '');
  if (!['approved', 'declined'].includes(decision)) throw bad('decision must be approved or declined');
  const row = one(await db(env, `creator_studio_release_requests?id=eq.${q(uuid(requestId, 'request id'))}&select=*&limit=1`));
  if (!row) throw bad('No such release request', 404);
  if (row.status !== 'requested') throw bad(`This request is already ${row.status}`, 409);
  if (decision === 'approved') {
    /* consent can be withdrawn after the request: check again before the owner's go-ahead */
    const master = one(await db(env, `creator_studio_assets?id=eq.${q(row.master_asset_id)}&select=id,source_take_ids&limit=1`));
    const blockers = master ? await releaseBlockers(env, row.project_id, master) : [{ take_id: null, label: null, reason: 'master_missing' }];
    if (blockers.length) throw bad('A take in this master no longer has its recorder\'s release consent', 409, { state: 'release_consent_missing', blockers });
  }
  await db(env, `creator_studio_release_requests?id=eq.${q(row.id)}&status=eq.requested`, { method: 'PATCH', body: { status: decision, decided_by: owner.id, decided_at: new Date().toISOString(), decision_note: body.note ? text(body.note, 'note', 1, 1000) : null } });
  const audited = await audit(env, owner, `studio.release.${decision}`, 'creator_studio_project', row.project_id, { request_id: row.id });
  /* Approval is the owner's go-ahead. Publishing goes through the existing Music review (music_operator_review),
     which checks the master's hash; this route never publishes. */
  return { ok: true, status: decision, next: decision === 'approved' ? 'Publish through Music review (/music-admin.html)' : null, audit: audited };
}

/* ---------- routing ---------- */
export function ownsStudioPath(rest) { return rest[0] === 'studio'; }
function only(m, want) { if (m !== want) throw bad('Method not allowed', 405); }
export async function routeStudio(request, env, options, rest) {
  const m = request.method;
  if (rest[1] === 'releases' && rest.length === 2) { only(m, 'GET'); return { body: { ok: true, ...(await releasesView(env)) }, cache: 'public, max-age=30' }; }
  if (rest[1] === 'release-control') {
    const owner = await options.requireHouseOwner(request, env);
    if (rest.length === 2) { only(m, 'GET'); return { body: { ok: true, ...(await releaseControl(env)) } }; }
    if (rest.length === 4 && rest[3] === 'decide') { only(m, 'POST'); return { body: await decideRelease(request, env, owner, rest[2]) }; }
    throw bad('HQ route not found', 404);
  }
  if (rest[1] !== 'projects') throw bad('HQ route not found', 404);
  if (rest.length === 2) {
    if (m === 'GET') return { body: await projectList(request, env, options) };
    if (m === 'POST') return { body: await createProject(request, env, options), status: 201 };
    only(m, 'GET');
  }
  const ctx = await member(request, env, options, rest[2]);
  const a = rest.slice(3);
  if (!a.length) { only(m, 'GET'); return { body: { ok: true, view: await projectView(env, ctx) } }; }
  if (a[0] === 'sessions' && a.length === 2) { only(m, 'GET'); return { body: await sessionVersion(env, ctx, a[1]) }; }
  only(m, 'POST');
  if (a[0] === 'session' && a.length === 1) return { body: await saveSession(request, env, ctx) };
  if (a[0] === 'takes') {
    if (a.length === 1) return { body: await createTake(request, env, ctx) };
    if (a.length === 3 && a[2] === 'finalize') return { body: await finalizeTake(env, ctx, a[1]) };
    if (a.length === 3 && a[2] === 'play') return { body: await playTake(env, ctx, a[1]) };
    if (a.length === 3 && a[2] === 'withdraw') return { body: await withdrawTake(request, env, ctx, a[1]) };
    if (a.length === 3 && a[2] === 'release-consent') return { body: await giveReleaseConsent(request, env, ctx, a[1]) };
    if (a.length === 4 && a[2] === 'release-consent' && a[3] === 'withdraw') return { body: await withdrawReleaseConsent(env, ctx, a[1]) };
  }
  if (a[0] === 'assets') {
    if (a.length === 1) return { body: await createAsset(request, env, ctx) };
    if (a.length === 3 && a[2] === 'finalize') return { body: await finalizeAsset(request, env, ctx, a[1]) };
    if (a.length === 3 && a[2] === 'play') return { body: await playAsset(env, ctx, a[1]) };
  }
  if (a[0] === 'notes' && a.length === 1) return { body: await addNote(request, env, ctx) };
  if (a[0] === 'credits' && a.length === 1) return { body: await setCredits(request, env, ctx) };
  if (a[0] === 'artwork' && a.length === 1) return { body: await setArtwork(request, env, ctx) };
  if (a[0] === 'release-requests' && a.length === 1) return { body: await requestRelease(request, env, ctx) };
  throw bad('This project has no such action', 404);
}
