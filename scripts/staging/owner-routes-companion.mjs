#!/usr/bin/env node
// ISOLATED STAGING COMPANION — fixture data for routes the isolated staging Core answers 503.
// NOT production and NOT real staging data. Every response carries `x-mccluster-fixture: isolated-staging-companion`
// and `fixture: true`, so the app can show it apart from what real staging answered.
//
// Identity is the real isolated-staging identity: the caller's bearer token is checked against the staging Core's own
// /auth/v1/user and /v1/workspaces/me (role owner or viewer). Owner routes require the owner; member routes accept both.
// The companion reads the staging access code from the private state file to pass the staging gate; it never logs it.
//
// Routes (the production contracts the website calls):
//   member  GET /v1/mnet/feed · /v1/mnet/live · /v1/mnet/missions
//   owner   GET /v1/comms/threads · /v1/comms/threads/:id/messages
//           GET /v1/sell/orders        (website merges shop leads, work orders/bookings and music orders)
//           GET /v1/social/accounts · /v1/social/campaigns · /v1/apps
//           GET /v1/ai/approvals · POST /v1/ai/approvals/:id/decision {decision: approve|decline}
//           GET /v1/analytics/visitors · regions · flows · identity · experience · errors · coverage · event-inventory
//           GET /v1/intel/geo
import http from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

export const FIXTURE = 'isolated-staging-companion';
const H = 3_600_000;

export function seed(now = Date.now()) {
  const at = h => new Date(now - h * H).toISOString();
  return {
    feed: [
      { id: 'p1', title: 'Studio night: “Satellite Heart” stems are up', author: 'Nova Reign', at: at(2), kind: 'post' },
      { id: 'p2', title: 'Mission recap: 14 neighborhoods mapped this week', author: 'Hitman’s Halo', at: at(9), kind: 'post' },
      { id: 'p3', title: 'New members welcome thread', author: 'McCluster', at: at(30), kind: 'post' },
    ],
    live: [
      { id: 'l1', title: 'Listening room: I AM HERE', status: 'live', listeners: 23, at: at(0.3) },
      { id: 'l2', title: 'Office hours with the label', status: 'scheduled', listeners: 0, at: new Date(now + 20 * H).toISOString() },
    ],
    missions: [
      { id: 'm1', title: 'Map three local venues', status: 'open', reward: '50 points', at: at(5) },
      { id: 'm2', title: 'Share a track with a friend', status: 'open', reward: '10 points', at: at(12) },
      { id: 'm3', title: 'Verify a news location', status: 'done', reward: '20 points', at: at(48) },
    ],
    threads: [
      { id: 't1', title: 'Booking request: Spring tour, Hartford', status: 'awaiting reply', last_message: 'Can we hold April 12?', at: at(1) },
      { id: 't2', title: 'Merch order #1042 question', status: 'human control', last_message: 'Wrong size, can I swap?', at: at(4) },
      { id: 't3', title: 'Press: playlist feature', status: 'answered', last_message: 'Thanks, sending assets.', at: at(26) },
    ],
    messages: { t1: [{ id: 'x1', role: 'contact', text: 'Hi! Can we hold April 12 for the Hartford date?', at: at(1) }],
                t2: [{ id: 'x2', role: 'contact', text: 'Wrong size, can I swap?', at: at(4) }],
                t3: [{ id: 'x3', role: 'owner', text: 'Thanks, sending assets.', at: at(26) }] },
    orders: [
      { id: 'o1', title: 'Print order: tour poster ×3', status: 'open', amount: '$45.00', source: 'shop leads', at: at(3) },
      { id: 'o2', title: 'Booking: listening party', status: 'open', amount: '$300.00', source: 'work bookings', at: at(20) },
      { id: 'o3', title: 'Music order: I AM HERE (digital)', status: 'done', amount: '$9.99', source: 'music orders', at: at(40) },
    ],
    accounts: [{ id: 'a1', title: 'Instagram · @mccluster', status: 'connected' }, { id: 'a2', title: 'YouTube · McCluster', status: 'needs reconnect' }],
    campaigns: [{ id: 'c1', title: 'Satellite Heart release week', status: 'scheduled', at: new Date(now + 48 * H).toISOString() },
                { id: 'c2', title: 'Tour announcement', status: 'draft' }],
    apps: [{ id: 'ap1', title: 'Equity Uprise', status: 'enabled' }, { id: 'ap2', title: 'Game Hub', status: 'enabled' }],
    approvals: [
      { id: 'ap-1', title: 'Send reply to “Booking request: Spring tour”', status: 'pending', requested_by: 'AI reply', at: at(0.5) },
      { id: 'ap-2', title: 'Publish campaign “Satellite Heart release week”', status: 'pending', requested_by: 'Create', at: at(2) },
    ],
    analytics: {
      visitors: { visitors: 1842, sessions: 2390, page_views: 7311, return_rate: 0.27 },
      regions: { items: [{ id: 'US', title: 'United States', value: 1104 }, { id: 'GB', title: 'United Kingdom', value: 212 }, { id: 'CA', title: 'Canada', value: 140 }] },
      flows: { items: [{ id: 'f1', title: 'Home → Listen → Album', value: 412 }, { id: 'f2', title: 'Globe → Story', value: 287 }] },
      identity: { signed_in: 318, anonymous: 1524, sign_ups: 41 },
      experience: { median_load_ms: 1420, p75_load_ms: 2310, interrupted_journeys: 19 },
      errors: { items: [{ id: 'e1', title: 'Audio stream stalled (listen.html)', value: 7 }, { id: 'e2', title: 'Globe tiles timeout', value: 3 }] },
      coverage: { tracked_pages: 64, untracked_pages: 5 },
      'event-inventory': { items: [{ id: 'ev1', title: 'play_start', value: 2210 }, { id: 'ev2', title: 'invite_open', value: 57 }] },
      geo: { items: [{ id: 'g1', title: 'Hartford, CT', value: 96 }, { id: 'g2', title: 'Atlanta, GA', value: 71 }] },
    },
  };
}

export function createCompanion({ stagingUrl, accessCode, verify, now = () => Date.now() } = {}) {
  let db = seed(now());
  let cookie = null;
  async function gate() {
    if (cookie) return cookie;
    const res = await fetch(new URL('/__staging/unlock', stagingUrl), { method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: new URL(stagingUrl).origin }, body: new URLSearchParams({ code: accessCode }) });
    cookie = (res.headers.get('set-cookie') || '').split(';')[0] || null;
    return cookie;
  }
  // Default verifier: ask the real isolated staging who this token belongs to and which role it holds.
  verify ??= async token => {
    const headers = { authorization: `Bearer ${token}`, cookie: await gate() };
    const user = await fetch(new URL('/auth/v1/user', stagingUrl), { headers });
    if (user.status !== 200) return null;
    const me = await fetch(new URL('/v1/workspaces/me', stagingUrl), { headers });
    const role = me.status === 200 ? (await me.json()).workspaces?.[0]?.role : null;
    return { ...(await user.json()), role };
  };
  const send = (res, status, value) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-mccluster-fixture': FIXTURE });
    res.end(JSON.stringify({ fixture: true, source: 'isolated staging companion (fixture data)', ...value }));
  };
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://companion.invalid'), p = url.pathname;
      if (p === '/health') return send(res, 200, { ok: true });
      if (p === '/__fixture/reset' && req.method === 'POST') { db = seed(now()); return send(res, 200, { reset: true }); }
      const token = String(req.headers.authorization || '').replace(/^Bearer /i, '');
      const user = token ? await verify(token) : null;
      if (!user) return send(res, 401, { error: 'Sign in to isolated staging first.' });
      const owner = user.role === 'owner';
      let m;
      if ((m = p.match(/^\/v1\/mnet\/(feed|live|missions)$/))) return send(res, 200, { items: db[m[1]] });
      if (!owner) return send(res, 403, { error: 'House owner required.' });
      if (p === '/v1/comms/threads') return send(res, 200, { items: db.threads });
      if ((m = p.match(/^\/v1\/comms\/threads\/([a-z0-9]+)\/messages$/))) return db.messages[m[1]] ? send(res, 200, { items: db.messages[m[1]] }) : send(res, 404, { error: 'Thread not found.' });
      if (p === '/v1/sell/orders') return send(res, 200, { items: db.orders });
      if (p === '/v1/social/accounts') return send(res, 200, { items: db.accounts });
      if (p === '/v1/social/campaigns') return send(res, 200, { items: db.campaigns });
      if (p === '/v1/apps') return send(res, 200, { items: db.apps });
      if (p === '/v1/ai/approvals') return send(res, 200, { items: db.approvals });
      if ((m = p.match(/^\/v1\/ai\/approvals\/([a-z0-9-]+)\/decision$/)) && req.method === 'POST') {
        const item = db.approvals.find(a => a.id === m[1]); if (!item) return send(res, 404, { error: 'Approval not found.' });
        let body = ''; for await (const c of req) { body += c; if (body.length > 2048) return send(res, 413, { error: 'Too large.' }); }
        const decision = JSON.parse(body || '{}').decision;
        if (!['approve', 'decline'].includes(decision)) return send(res, 400, { error: 'decision must be approve or decline.' });
        if (item.status !== 'pending') return send(res, 409, { error: 'Already decided.' });
        item.status = decision === 'approve' ? 'approved' : 'declined'; item.decided_at = new Date(now()).toISOString();
        return send(res, 200, { item });
      }
      if ((m = p.match(/^\/v1\/(?:analytics|intel)\/([a-z-]+)$/)) && db.analytics[m[1]]) return send(res, 200, db.analytics[m[1]]);
      return send(res, 404, { error: 'Not served by the companion.' });
    } catch { return send(res, 500, { error: 'Companion error.' }); }
  });
  return { server, db: () => db };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const stateFile = process.env.MCCLUSTER_STAGING_STATE_FILE;
  if (!stateFile || !path.isAbsolute(stateFile)) throw new Error('Set MCCLUSTER_STAGING_STATE_FILE to the absolute staging state path.');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const port = Number(process.env.COMPANION_PORT || 57673);
  const { server } = createCompanion({ stagingUrl: `http://127.0.0.1:${state.port}`, accessCode: state.access_code });
  server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ event: 'companion_ready', fixture: FIXTURE, url: `http://127.0.0.1:${port}` })));
}
