import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fleetEvidenceEnabled, normalizeFleetGit, projectFleetMachine, uniqueOwnedFleetNodes } from '../../core/src/compute/fleet-evidence.mjs';
import { readFleetGitEvidence } from '../../core/src/compute/fleet-git-evidence.mjs';

const now = Date.parse('2026-11-30T08:30:00Z');
const date = delta => new Date(now + delta).toISOString();
const org = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
const nodeId = 'node_' + 'a'.repeat(24), otherId = 'node_' + 'b'.repeat(24);
const leaseId = '33333333-3333-4333-8333-333333333333', taskId = '44444444-4444-4444-8444-444444444444';
const git = { repo: 'mcclusterishere/mccluster', baseline_ref: 'refs/remotes/origin/main', baseline_sha: 'a'.repeat(40),
  head_sha: 'b'.repeat(40), ahead: 2, behind: 1, collected_at: date(-2000) };
const owned = { org_id: org, id: nodeId, display_name: 'Prime', state: 'online', last_seen_at: date(-2000),
  labels: { enrolled_trust: 'owned', credential: 'hide-it' }, inventory: { hostname: '192.168.0.5', runtime: { fleet_git_evidence: git } } };
const lease = { id: leaseId, task_id: taskId, node_id: nodeId, status: 'done', completed_at: date(-4000),
  ops_compute_tasks: { id: taskId, org_id: org, status: 'done', capability: 'ai.chat' },
  result: 'private output', lease_token_hash: 'hide-it' };

test('boundaries: disabled by default and only unique owned enrolled nodes in this tenant', () => {
  assert.equal(fleetEvidenceEnabled({}), false);
  assert.deepEqual(uniqueOwnedFleetNodes([owned, { ...owned, id: otherId, org_id: other }, { ...owned, id: otherId, labels: { enrolled_trust: 'member' } }], org), [owned]);
  assert.deepEqual(uniqueOwnedFleetNodes([owned, { ...owned }], org), []);
});

test('minimal projection separates heartbeat age, Git cache age, and persisted receipt time', () => {
  const projection = projectFleetMachine(owned, [lease, lease], org, now);
  assert.equal(projection.state, 'online');
  assert.equal(projection.git_status, 'fresh');
  assert.deepEqual(projection.receipts, [{ receipt_id: leaseId, task_id: taskId, result: 'completed',
    completed_at: date(-4000), capability: 'ai.chat', provenance: 'persisted_compute_lease' }]);
  assert.equal(projection.git.baseline_kind, 'local_tracking_ref_not_remote_verified');
  assert.doesNotMatch(JSON.stringify(projection), /private|192\.168|credential|hide-it|lease_token/);
  assert.equal(projectFleetMachine({ ...owned, last_seen_at: date(-180000) }, [], org, now).state, 'offline');
  assert.equal(projectFleetMachine({ ...owned, last_seen_at: date(2) }, [], org, now).state, 'unknown');
  assert.equal(projectFleetMachine(owned, null, org, now).receipt_feed, 'unavailable');
  assert.equal(normalizeFleetGit({ ...git, collected_at: date(-300000) }, now).freshness, 'stale');
});

test('future, spoofed, cross-org and ambiguous evidence fail closed', () => {
  for (const patch of [{ collected_at: date(2) }, { head_sha: 'secret' }, { ahead: 1.4 }, { raw_path: '/home/private' },
    { baseline_ref: 'refs/heads/other' }, { baseline_sha: git.head_sha }, { ahead: 0, behind: 0 }]) {
    assert.equal(normalizeFleetGit({ ...git, ...patch }, now), null);
  }
  for (const row of [{ ...lease, node_id: otherId }, { ...lease, completed_at: date(1) },
    { ...lease, ops_compute_tasks: { ...lease.ops_compute_tasks, org_id: other } },
    { ...lease, ops_compute_tasks: { ...lease.ops_compute_tasks, status: 'running' } }]) {
    assert.deepEqual(projectFleetMachine(owned, [row], org, now).receipts, []);
  }
  assert.deepEqual(projectFleetMachine(owned, [lease, { ...lease, id: org }], org, now).receipts, []);
  assert.deepEqual(projectFleetMachine(owned, [lease, { ...lease, id: org, node_id: otherId }], org, now).receipts, []);
});

test('real offline git metadata collector measures independent ahead/behind and excludes remote/path', t => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'mcc-fleet-proof-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim();
  const commit = body => { writeFileSync(path.join(dir,'fixture.txt'), body); run('add','fixture.txt'); run('commit','-qm','fixture'); };
  run('init','-q'); run('config','user.name','Fixture'); run('config','user.email','fixture@example.invalid');
  run('remote','add','origin','https://hidden-user:hidden-password@github.com/mcclusterishere/mccluster.git');
  commit('root');
  const root = run('rev-parse','HEAD');
  commit('main');
  const main = run('rev-parse','HEAD');
  run('update-ref','refs/remotes/origin/main', main);
  run('checkout','--detach','-q',root);
  commit('one'); commit('two');
  const env = { ...process.env, MCCLUSTER_FLEET_EVIDENCE: 'staging', MCCLUSTER_FLEET_EVIDENCE_REPO_DIR: dir };
  const observed = readFleetGitEvidence({ env, now: () => now });
  assert.deepEqual(observed, { ...git, baseline_sha: main, head_sha: run('rev-parse','HEAD'), collected_at: date(0) });
  assert.doesNotMatch(JSON.stringify(observed), /hidden-user|hidden-password|fixture\.txt/);
  run('remote','set-url','origin','https://github.com/unowned/repo.git');
  assert.equal(readFleetGitEvidence({ env }), null);
});

test('generic enrollment/input cannot claim signed Git evidence; only fresh canonical payload upgrades', async () => {
  const { validateInventory } = await import('../../core/src/compute/protocol.mjs');
  const { fleetGitForSignedHeartbeat } = await import('../../core/src/compute/fleet-evidence.mjs');
  assert.deepEqual(validateInventory({ runtime: { fleet_git_evidence: git, preserve: 'existing' } }).runtime, { preserve: 'existing' });
  assert.deepEqual(fleetGitForSignedHeartbeat(git, now), git);
  assert.equal(fleetGitForSignedHeartbeat({ ...git, collected_at: date(-300000) }, now), null);
});

test('existing owner MCP verifies tenant and signs opt-in evidence dispatch', async t => {
  const { handleCoreMcp } = await import('../../workers/mccluster-mcp/src/mcp.js');
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  let member = true;
  const dispatches = [];
  const name = 'core.compute.devices.evidence';
  const env = { SUPABASE_URL: 'https://tenant.fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
    CORE_BROKER_URL: 'https://broker.fixture.invalid', CORE_BROKER_TOKEN: 'fixture', CORE_EDGE_SIGNING_KEY: 'fixture' };
  globalThis.fetch = async (where, opts) => {
    if (String(where).includes('/orgs?')) return Response.json([{ id: org }]);
    if (String(where).includes('/org_members?')) return Response.json(member ? [{ org_id: org }] : []);
    assert.equal(String(where), 'https://broker.fixture.invalid/mcp');
    assert.ok(opts.headers['x-mccluster-signature']);
    const rpc = JSON.parse(new TextDecoder().decode(opts.body));
    dispatches.push(rpc);
    return Response.json({ jsonrpc: '2.0', id: 1, result: rpc.method === 'tools/list'
      ? { tools: [{ name }, { name: 'raw.shell' }] } : { content: [] } });
  };
  const stage = { ...env, MCCLUSTER_FLEET_EVIDENCE: 'staging' }, realActor = { id: other };
  const ask = (method, params, config = stage, actor = realActor) => handleCoreMcp(new Request('https://edge.fixture.invalid/mcp', {
    method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  }), config, actor);
  assert.deepEqual((await ask('tools/list', {}, env)).body.result.tools, []);
  assert.deepEqual((await ask('tools/list', {})).body.result.tools, [{ name }]);
  assert.ok((await ask('tools/call', { name }, env)).body.result.isError);
  assert.equal((await ask('tools/call', { name }, stage, null)).status, 401);
  const args = { name, arguments: { org_id: other }, _meta: { 'mccluster/actor': { user_id: org } } };
  assert.equal((await ask('tools/call', args)).status, 200);
  assert.equal(dispatches.at(-1).params.arguments.org_id, org);
  assert.equal(dispatches.at(-1).params._meta['mccluster/actor'].user_id, realActor.id);
  member = false;
  assert.equal((await ask('tools/call', args)).status, 403);
  assert.equal(dispatches.length, 3);
});
