import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { test } from 'node:test';
import { servePilot } from '../bin/owner-pilot.mjs';

async function get(app, path) {
  return new Promise((resolve, reject) => {
    const req = request(app.origin + path, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function call(app, action, data, key = app.access) {
  return new Promise((resolve, reject) => {
    const req = request(app.origin + '/action', { method: 'POST', headers: {
      'Content-Type': 'application/json', origin: app.origin, 'x-fixture-key': key,
    } }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks)) }));
    });
    req.on('error', reject);
    req.end(JSON.stringify({ action, data }));
  });
}

test('owner pilot over its loopback API: wait, opt-in fallback, exact approval, mock delivery and reply, restart', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'owner-pilot-'));
  const app = await servePilot({ dir, port: 0 });
  t.after(() => app.server.close());
  const page = await get(app, '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /Outreach Control Room/);
  const ui = await get(app, '/ui.js');
  assert.equal(ui.status, 200);
  assert.match(ui.body, /Approve exact mock draft/);
  const act = async (action, data) => {
    const result = await call(app, action, data);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  assert.equal((await call(app, 'status', {}, 'wrong')).status, 403);
  const blocked = await act('research', { shiloh: 'busy' });
  assert.equal(blocked.job.status, 'waiting_for_worker');
  assert.equal(blocked.drafts.length, 0);
  await act('settings', { paused: true, preferredNode: 'shiloh', fallback: 'ovh', maxDrafts: 1 });
  assert.equal((await call(app, 'research', { shiloh: 'offline' })).status, 400);
  await act('settings', { paused: false, preferredNode: 'shiloh', fallback: 'ovh', maxDrafts: 1 });
  const found = await act('research', { shiloh: 'offline' });
  assert.equal(found.job.selectedNode, 'ovh');
  assert.equal(found.job.fallbackUsed, true);
  assert.equal(found.drafts.length, 1);
  const d = found.drafts[0];
  assert.ok(d.sources.email && d.sources.hooks.length);
  const exact = { id: d.id, digest: d.digest };
  assert.equal((await call(app, 'mock-send', exact)).status, 400);
  assert.equal((await call(app, 'decide', { ...exact, digest: 'stale', decision: 'approve' })).status, 400);
  await act('decide', { ...exact, decision: 'approve' });
  const results = await Promise.all([call(app, 'mock-send', exact), call(app, 'mock-send', exact)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  const sent = results.find(r => r.status === 200).body;
  assert.equal(sent.outbox.length, 1);
  assert.equal(sent.liveDelivery, false);
  const [{ threadId }] = sent.outbox;
  const replied = await act('mock-reply', { threadId });
  assert.equal(replied.inbox[0].threadId, threadId);
  assert.ok(replied.suppressions.includes(d.to_email));
  assert.equal((await act('mock-reply', { threadId })).inbox.length, 1);
  assert.equal((await call(app, 'mock-send', exact)).status, 400);
  const restarted = await servePilot({ dir, port: 0 });
  t.after(() => restarted.server.close());
  const saved = await call(restarted, 'status');
  assert.equal(saved.body.outbox.length, 1);
  assert.equal(saved.body.inbox.length, 1);
  assert.equal(saved.body.settings.fallback, 'ovh');
});

async function raw(app, headers, body = '{"action":"status","data":{}}') {
  return new Promise((resolve, reject) => {
    const req = request(app.origin + '/action', { method: 'POST', headers }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('owner pilot refuses stale approvals, foreign callers, paused or suppressed sends, and recovers an interrupted run', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'owner-pilot-'));
  const app = await servePilot({ dir, port: 0 });
  t.after(() => app.server.close());
  const ok = async (action, data) => {
    const r = await call(app, action, data);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const json = { 'Content-Type': 'application/json', 'x-fixture-key': app.access };
  assert.equal(await raw(app, { ...json, origin: 'https://evil.example' }), 403);
  assert.equal(await raw(app, { ...json, origin: app.origin, host: 'evil.example' }), 403);
  assert.equal(await raw(app, { ...json, origin: app.origin, 'Content-Type': 'text/plain' }), 403);
  assert.equal(await raw(app, { ...json, origin: app.origin }, JSON.stringify({ action: 'status', pad: 'x'.repeat(9000) })), 413);

  await ok('settings', { paused: false, preferredNode: 'ovh', fallback: 'none', maxDrafts: 2 });
  const run = await ok('research', { shiloh: 'ready' });
  assert.equal(run.job.selectedNode, 'ovh');
  assert.equal(run.job.fallbackUsed, false);
  assert.ok(run.drafts.length >= 2, 'fixture should yield two drafts');
  const [a, b] = run.drafts;
  const recipients = run.drafts.map(d => d.to_email.toLowerCase());
  assert.equal(new Set(recipients).size, recipients.length, 'one draft per recipient');
  assert.ok(recipients.every(r => /\.(example|test|invalid)$/.test(r)), 'fictional recipients only');
  assert.equal(run.liveDelivery, false);

  // A digest from another draft, or a stale one, is not approval of this text.
  assert.equal((await call(app, 'decide', { id: a.id, digest: b.digest, decision: 'approve' })).status, 400);
  assert.equal((await call(app, 'mock-send', { id: a.id, digest: a.digest })).status, 400, 'unapproved draft cannot be released');
  await ok('decide', { id: a.id, digest: a.digest, decision: 'approve' });
  assert.equal((await call(app, 'decide', { id: a.id, digest: a.digest, decision: 'approve' })).status, 400, 'decision is single-use');

  await ok('settings', { paused: true, preferredNode: 'ovh', fallback: 'none', maxDrafts: 2 });
  assert.equal((await call(app, 'mock-send', { id: a.id, digest: a.digest })).status, 400, 'pause blocks release');
  await ok('settings', { paused: false, preferredNode: 'ovh', fallback: 'none', maxDrafts: 2 });

  const suppressed = await ok('suppress', { to: a.to_email.toUpperCase() });
  assert.equal(suppressed.drafts.find(d => d.id === a.id).status, 'suppressed');
  assert.equal(suppressed.drafts.find(d => d.id === a.id).approval, null);
  assert.equal((await call(app, 'mock-send', { id: a.id, digest: a.digest })).status, 400, 'suppression beats approval');
  assert.equal((await call(app, 'suppress', { to: 'someone@gmail.com' })).status, 400, 'real addresses are refused');
  assert.equal(suppressed.outbox.length, 0);

  const again = await ok('research', { shiloh: 'ready' });
  assert.equal(again.drafts.filter(d => d.to_email.toLowerCase() === a.to_email.toLowerCase()).length, 1, 'no second draft to a known recipient');

  // A crash mid-run leaves status 'running'; reopening marks it interrupted instead of resuming silently.
  app.server.close();
  const file = join(dir, 'owner-pilot.json');
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  saved.job.status = 'running';
  writeFileSync(file, JSON.stringify(saved));
  const reopened = await servePilot({ dir, port: 0 });
  t.after(() => reopened.server.close());
  const status = await call(reopened, 'status');
  assert.equal(status.body.job.status, 'interrupted');
  assert.equal(status.body.events.at(-1).type, 'job.interrupted');
});
