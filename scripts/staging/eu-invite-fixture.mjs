#!/usr/bin/env node
// STAGING FIXTURE — Equity Uprise creator workspaces and invite links. NOT a production service.
//
// Reuses the existing shapes where they exist:
//   - a creator workspace is an org (public.orgs); a fan who accepts an invite becomes an org member with the
//     existing least-privileged role 'viewer' (public.org_members), shown to people as "member";
//   - GET /v1/workspaces/me answers in the production shape (workers/mccluster/src/entry.js):
//     { workspaces: [{ org_id, slug, kind, role, enabled, name }], default_org_id, profile }.
// Fills gaps the current backend does not have, and labels them as fixture-only:
//   - shareable invite LINKS with expiry (public.org_invitations is email-based, with no token or expiry);
//   - creator branding, a public web preview, saved artists and opt-in discovery.
// Identities are synthetic (*.fixture.invalid, password "staging-fixture"). Loopback only. Every response carries
// `x-mccluster-fixture: equity-uprise-staging`, and JSON bodies carry `fixture: true`.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const FIXTURE = 'equity-uprise-staging';
export const PASSWORD = 'staging-fixture';
const DAY = 86_400_000;

export function seed(now = Date.now()) {
  const id = name => createHash('sha256').update(`eu-fixture:${name}`).digest('hex').replace(/^(.{8})(.{4})(.{3})(.{3})(.{12}).*/, '$1-$2-4$3-8$4-$5');
  const users = {
    nova: { id: id('nova'), email: 'nova@creator.fixture.invalid', name: 'Nova Reign (fixture creator A)' },
    dex: { id: id('dex'), email: 'dex@creator.fixture.invalid', name: 'Dex Atlas (fixture creator B)' },
    fan: { id: id('fan'), email: 'jordan@member.fixture.invalid', name: 'Jordan (fixture member)' },
  };
  const workspaces = {
    'nova-reign': { org_id: id('org-nova'), slug: 'nova-reign', name: 'Nova Reign', owner: users.nova.id, discoverable: true,
      tagline: 'Late-night soul from the 203.', brand: { accent: '#ff6f61', ink: '#12060a', surface: '#2a1016' },
      public_posts: [{ id: 'np1', title: 'New single “Satellite Heart” out Friday', body: 'Preview the hook and pre-save.' }],
      published_at: new Date(now - 3 * DAY).toISOString(),
      private_posts: [{ id: 'nv1', title: 'Members: demo of “Satellite Heart” (rough mix)', body: 'Thanks for being here first. Tell me what you hear.' }] },
    'dex-atlas': { org_id: id('org-dex'), slug: 'dex-atlas', name: 'Dex Atlas', owner: users.dex.id, discoverable: false,
      tagline: 'Maps, drums and cold weather.', brand: { accent: '#3fb6ff', ink: '#04101a', surface: '#0d2435' },
      public_posts: [{ id: 'dp1', title: 'Studio diary #4', body: 'Field recordings from Lake Erie.' }],
      published_at: new Date(now - 3 * DAY).toISOString(),
      private_posts: [{ id: 'dv1', title: 'Members only: unreleased “North Line” stems', body: 'Private to Dex Atlas members.' }] },
  };
  const members = [
    { org_id: workspaces['nova-reign'].org_id, profile_id: users.nova.id, role: 'owner' },
    { org_id: workspaces['dex-atlas'].org_id, profile_id: users.dex.id, role: 'owner' },
  ];
  const invites = {
    // One artist inviting one fan: a single-use link valid for 7 days.
    'nova-fan-invite': { code: 'nova-fan-invite', slug: 'nova-reign', created_by: users.nova.id, expires_at: new Date(now + 7 * DAY).toISOString(), claimed_by: null, claimed_at: null },
    // An invitation that already expired, for the expiry check.
    'nova-expired-invite': { code: 'nova-expired-invite', slug: 'nova-reign', created_by: users.nova.id, expires_at: new Date(now - DAY).toISOString(), claimed_by: null, claimed_at: null },
  };
  return { users, workspaces, members, invites, saved: {}, discovery: {}, sessions: {} };
}

export function createFixture({ stateFile = null, now = () => Date.now(), publicOrigin = 'http://127.0.0.1:57670', appScheme = 'mcclusterstaging' } = {}) {
  let db = stateFile && fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : seed(now());
  const save = () => { if (stateFile) { fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 }); fs.writeFileSync(stateFile, JSON.stringify(db, null, 2), { mode: 0o600 }); } };
  save();
  const userById = id => Object.values(db.users).find(u => u.id === id);
  const send = (res, status, value, type = 'application/json', extra = {}) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-mccluster-fixture': FIXTURE, ...extra });
    res.end(type === 'application/json' ? JSON.stringify({ fixture: true, ...value }) : value);
  };
  const role = (slug, userId) => db.members.find(m => m.org_id === db.workspaces[slug]?.org_id && m.profile_id === userId)?.role || null;
  const publicView = w => ({ slug: w.slug, name: w.name, tagline: w.tagline, brand: w.brand, creator: userById(w.owner)?.name, public_posts: w.public_posts,
    preview_url: `${publicOrigin}/w/${w.slug}` });
  const inviteState = inv => !inv ? 'not_found' : inv.claimed_by ? 'used' : Date.parse(inv.expires_at) <= now() ? 'expired' : 'valid';
  const appLink = code => `${appScheme}://invite/${encodeURIComponent(code)}`;
  const body = async req => { let s = ''; for await (const c of req) { s += c; if (s.length > 16384) throw Object.assign(new Error('Too large'), { status: 413 }); } return s ? JSON.parse(s) : {}; };
  const html = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function previewPage(w, code) {
    const inv = code ? db.invites[code] : null, state = code ? inviteState(inv?.slug === w.slug ? inv : null) : null;
    const b = w.brand;
    const inviteBlock = !code ? '' : state === 'valid'
      ? `<p class="invite">You're invited to join <b>${html(w.name)}</b>'s workspace on Equity Uprise. Invite expires ${html(new Date(inv.expires_at).toUTCString())}.</p>
         <a class="btn" id="open" href="${appLink(code)}">Open in the McCluster app</a>
         <div class="install"><p>Don't have the app yet?</p><a class="btn ghost" href="#install" id="install">Install McCluster (staging build)</a>
         <p class="small">After installing, come back here and tap <b>Reopen this invite</b>. Your invite is kept in this link; nothing is tracked.</p>
         <a class="btn ghost" id="reopen" href="${appLink(code)}">Reopen this invite</a></div>`
      : `<p class="invite bad">${state === 'expired' ? 'This invitation has expired. Ask the artist for a new link.' : state === 'used' ? 'This invitation was already used.' : 'This invitation is not valid.'}</p>`;
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${html(w.name)} · Equity Uprise</title>
<style>body{margin:0;background:${b.ink};color:#f4efe6;font:16px/1.5 -apple-system,system-ui,sans-serif}main{max-width:560px;margin:0 auto;padding:28px 20px}
.fx{display:inline-block;font-size:11px;letter-spacing:.08em;background:#e8c877;color:#111;padding:3px 8px;border-radius:99px}h1{font-size:44px;line-height:1;margin:18px 0 6px;color:${b.accent};text-transform:uppercase}
.card{background:${b.surface};border-radius:18px;padding:16px;margin:14px 0}.btn{display:block;text-align:center;background:${b.accent};color:#111;font-weight:700;padding:14px;border-radius:99px;margin:10px 0;text-decoration:none}
.ghost{background:transparent;color:#f4efe6;border:1px solid #f4efe655}.invite{font-size:17px}.bad{color:#ff8a80}.small{font-size:13px;color:#f4efe6aa}</style>
<main><span class="fx">STAGING FIXTURE · not production</span><p>Equity Uprise</p><h1>${html(w.name)}</h1><p>${html(w.tagline)}</p>
${inviteBlock}${w.public_posts.map(p => `<div class="card"><b>${html(p.title)}</b><p>${html(p.body)}</p></div>`).join('')}
<p class="small">Public preview. Members-only posts appear in the app after you join.</p></main>`;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, publicOrigin);
      const p = url.pathname;
      const token = String(req.headers.authorization || '').replace(/^Bearer /i, '');
      const session = token && db.sessions[createHash('sha256').update(token).digest('hex')];
      const user = session && Date.parse(session.expires_at) > now() ? userById(session.user_id) : null;
      const need = () => { if (!user) throw Object.assign(new Error('Sign in first.'), { status: 401 }); return user; };
      let m;

      if (p === '/health') return send(res, 200, { ok: true, service: 'equity-uprise-invite-fixture' });
      // Test hook: restore the seed (loopback fixture only, used by the UI tests between cases).
      if (p === '/__fixture/reset' && req.method === 'POST') { db = seed(now()); save(); return send(res, 200, { reset: true }); }
      if (p === '/auth/v1/token' && req.method === 'POST') {
        const input = await body(req);
        const u = Object.values(db.users).find(x => x.email === String(input.email || '').toLowerCase());
        const ok = u && input.password && timingSafeEqual(createHash('sha256').update(String(input.password)).digest(), createHash('sha256').update(PASSWORD).digest());
        if (!ok) return send(res, 401, { error: 'Email or password is incorrect.' });
        const raw = randomBytes(32).toString('base64url');
        db.sessions[createHash('sha256').update(raw).digest('hex')] = { user_id: u.id, expires_at: new Date(now() + 30 * DAY).toISOString() }; save();
        return send(res, 200, { access_token: raw, token_type: 'bearer', user: { id: u.id, email: u.email, name: u.name } });
      }
      if (p === '/auth/v1/user') { const u = need(); return send(res, 200, { user: { id: u.id, email: u.email, name: u.name } }); }
      if (p === '/v1/workspaces/me') {
        const u = need();
        const mine = db.members.filter(x => x.profile_id === u.id).map(x => { const w = Object.values(db.workspaces).find(w => w.org_id === x.org_id);
          return { org_id: w.org_id, slug: w.slug, kind: 'creator', role: x.role, enabled: true, name: w.name }; });
        return send(res, 200, { workspaces: mine, default_org_id: mine[0]?.org_id || null, profile: { id: u.id, email: u.email, name: u.name } });
      }
      if ((m = p.match(/^\/v1\/eu\/workspaces\/([a-z0-9-]+)\/public$/))) {
        const w = db.workspaces[m[1]]; if (!w) return send(res, 404, { error: 'Workspace not found.' });
        return send(res, 200, { workspace: publicView(w) });
      }
      if ((m = p.match(/^\/v1\/eu\/workspaces\/([a-z0-9-]+)\/private$/))) {
        const u = need(), w = db.workspaces[m[1]]; if (!w) return send(res, 404, { error: 'Workspace not found.' });
        const r = role(w.slug, u.id);
        if (!r) return send(res, 403, { error: `Members only. ${w.name}'s private workspace is not shared with this account.` });
        return send(res, 200, { workspace: publicView(w), role: r === 'viewer' ? 'member' : r, permissions: r === 'owner' ? ['read', 'post', 'invite', 'brand'] : ['read'], private_posts: w.private_posts });
      }
      if ((m = p.match(/^\/v1\/eu\/workspaces\/([a-z0-9-]+)\/invites$/)) && req.method === 'POST') {
        const u = need(), w = db.workspaces[m[1]]; if (!w) return send(res, 404, { error: 'Workspace not found.' });
        if (role(w.slug, u.id) !== 'owner') return send(res, 403, { error: 'Only the creator can invite to this workspace.' });
        const code = randomBytes(12).toString('base64url');
        db.invites[code] = { code, slug: w.slug, created_by: u.id, expires_at: new Date(now() + 7 * DAY).toISOString(), claimed_by: null, claimed_at: null }; save();
        return send(res, 201, { code, expires_at: db.invites[code].expires_at, url: `${publicOrigin}/w/${w.slug}?invite=${code}`, app_url: appLink(code) });
      }
      if ((m = p.match(/^\/v1\/eu\/invites\/([A-Za-z0-9_-]+)$/)) && req.method === 'GET') {
        const inv = db.invites[m[1]], state = inviteState(inv);
        return send(res, 200, { state, expires_at: inv?.expires_at || null, workspace: inv ? publicView(db.workspaces[inv.slug]) : null });
      }
      if ((m = p.match(/^\/v1\/eu\/invites\/([A-Za-z0-9_-]+)\/accept$/)) && req.method === 'POST') {
        const u = need(), inv = db.invites[m[1]], state = inviteState(inv);
        if (state === 'not_found') return send(res, 404, { error: 'This invitation is not valid.' });
        if (state === 'expired') return send(res, 410, { error: 'This invitation has expired. Ask the artist for a new link.' });
        const w = db.workspaces[inv.slug];
        if (state === 'used' && inv.claimed_by !== u.id) return send(res, 409, { error: 'This invitation was already used.' });
        if (!role(w.slug, u.id)) db.members.push({ org_id: w.org_id, profile_id: u.id, role: 'viewer' });
        if (!inv.claimed_by) { inv.claimed_by = u.id; inv.claimed_at = new Date(now()).toISOString(); }
        save();
        return send(res, 200, { joined: true, role: role(w.slug, u.id) === 'owner' ? 'owner' : 'member', workspace: publicView(w) });
      }
      // Creator studio: the owner edits a draft of the branded mini app, previews it, then publishes it.
      if ((m = p.match(/^\/v1\/eu\/workspaces\/([a-z0-9-]+)\/studio(\/publish)?$/))) {
        const u = need(), w = db.workspaces[m[1]]; if (!w) return send(res, 404, { error: 'Workspace not found.' });
        if (role(w.slug, u.id) !== 'owner') return send(res, 403, { error: 'Only the creator can edit this workspace.' });
        const live = () => ({ name: w.name, tagline: w.tagline, brand: w.brand, discoverable: w.discoverable, announcement: w.public_posts[0] || null });
        if (!m[2] && req.method === 'GET') return send(res, 200, { draft: w.draft || live(), published: live(), published_at: w.published_at, has_unpublished_changes: Boolean(w.draft) });
        if (!m[2] && req.method === 'PUT') {
          const input = await body(req), hexOK = v => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v), text = (v, n) => typeof v === 'string' && v.trim().length > 0 && v.length <= n;
          const b = input.brand || {};
          if (!text(input.name, 60) || (input.tagline != null && typeof input.tagline !== 'string') || String(input.tagline || '').length > 140 || ![b.accent, b.ink, b.surface].every(hexOK))
            return send(res, 400, { error: 'Check the name (up to 60 characters), tagline (up to 140) and the three colors (#RRGGBB).' });
          const a = input.announcement;
          if (a && (!text(a.title, 120) || String(a.body || '').length > 500)) return send(res, 400, { error: 'The announcement needs a title (up to 120 characters).' });
          w.draft = { name: input.name.trim(), tagline: String(input.tagline || '').trim(), brand: { accent: b.accent, ink: b.ink, surface: b.surface },
            discoverable: Boolean(input.discoverable), announcement: a ? { id: 'ann', title: a.title.trim(), body: String(a.body || '').trim() } : null };
          save(); return send(res, 200, { draft: w.draft, has_unpublished_changes: true });
        }
        if (m[2] && req.method === 'POST') {
          if (w.draft) {
            Object.assign(w, { name: w.draft.name, tagline: w.draft.tagline, brand: w.draft.brand, discoverable: w.draft.discoverable });
            if (w.draft.announcement) w.public_posts = [w.draft.announcement, ...w.public_posts.filter(x => x.id !== 'ann')].slice(0, 5);
            delete w.draft;
          }
          w.published_at = new Date(now()).toISOString(); save();
          return send(res, 200, { published: live(), published_at: w.published_at, preview_url: `${publicOrigin}/w/${w.slug}` });
        }
        return send(res, 405, { error: 'Method not allowed.' });
      }
      if (p === '/v1/eu/me/home') {
        const u = need();
        const joined = db.members.filter(x => x.profile_id === u.id && x.role === 'viewer').map(x => publicView(Object.values(db.workspaces).find(w => w.org_id === x.org_id)));
        const owned = db.members.filter(x => x.profile_id === u.id && x.role === 'owner').map(x => publicView(Object.values(db.workspaces).find(w => w.org_id === x.org_id)));
        return send(res, 200, { saved_artists: (db.saved[u.id] || []).map(s => publicView(db.workspaces[s])), joined, owned, discovery_opt_in: Boolean(db.discovery[u.id]) });
      }
      if ((m = p.match(/^\/v1\/eu\/me\/saved\/([a-z0-9-]+)$/)) && (req.method === 'PUT' || req.method === 'DELETE')) {
        const u = need(); if (!db.workspaces[m[1]]) return send(res, 404, { error: 'Workspace not found.' });
        const set = new Set(db.saved[u.id] || []); req.method === 'PUT' ? set.add(m[1]) : set.delete(m[1]); db.saved[u.id] = [...set]; save();
        return send(res, 200, { saved_artists: db.saved[u.id] });
      }
      if (p === '/v1/eu/me/discovery' && req.method === 'PUT') { const u = need(); db.discovery[u.id] = Boolean((await body(req)).opt_in); save(); return send(res, 200, { discovery_opt_in: db.discovery[u.id] }); }
      if (p === '/v1/eu/discover') {
        const u = need(); if (!db.discovery[u.id]) return send(res, 403, { error: 'Discovery is off. Turn it on in your home to see artists.' });
        return send(res, 200, { artists: Object.values(db.workspaces).filter(w => w.discoverable).map(publicView) });
      }
      if ((m = p.match(/^\/w\/([a-z0-9-]+)$/)) && req.method === 'GET') {
        const w = db.workspaces[m[1]]; if (!w) return send(res, 404, 'Not found', 'text/plain');
        return send(res, 200, previewPage(w, url.searchParams.get('invite')), 'text/html; charset=utf-8');
      }
      return send(res, 404, { error: 'Not found.' });
    } catch (error) { return send(res, error.status || 500, { error: error.status ? error.message : 'Fixture error.' }); }
  });
  return { server, db: () => db, reset: () => { db = seed(now()); save(); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.EU_FIXTURE_PORT || 57670);
  const stateFile = process.env.EU_FIXTURE_STATE || null;
  if (stateFile && !path.isAbsolute(stateFile)) throw new Error('EU_FIXTURE_STATE must be absolute.');
  const fixture = createFixture({ stateFile, publicOrigin: `http://127.0.0.1:${port}` });
  if (process.argv.includes('--reset')) fixture.reset();
  fixture.server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ event: 'eu_invite_fixture_ready', fixture: FIXTURE, url: `http://127.0.0.1:${port}` })));
}
