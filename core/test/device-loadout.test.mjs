import test from 'node:test';
import assert from 'node:assert/strict';
import { projectDeviceLoadout } from '../src/compute/device-loadout.mjs';
import { createDeviceService } from '../src/compute/devices.mjs';
import { DEVICE_TOOLS } from '../src/tools/devices.mjs';

const ORG = '11111111-1111-4111-8111-111111111111';
const owner = { actor: { kind: 'owner', user_id: '22222222-2222-4222-8222-222222222222' } };
const other = '33333333-3333-4333-8333-333333333333';
const device = 'node_' + 'a'.repeat(24);
const now = Date.parse('2026-11-30T06:00:00Z');
const at = delta => new Date(now + delta).toISOString();
const radeon = { vendor: 'AMD', model: 'Radeon 780M', memory: 'shared', vram_bytes: 123, uuid: 'private-gpu-id', driver: 'raw' };
const row = {
  id: device, org_id: ORG, display_name: 'Prime', state: 'online', last_seen_at: at(-2000),
  labels: { role: 'gpu-laptop', site: 'owner-windows-gpu', enrolled_trust: 'owned', secret: 'mcen1_hidden' },
  inventory: { platform: 'win32', arch: 'x64', hostname: '192.168.1.1', memory_bytes: 16 * 2 ** 30, cpu_count: 8,
    gpus: [radeon], runtime: { hardware_mode: 'gpu-verified', gpu_probe: { errors: ['C:\private\renderer.exe'] } } },
  capabilities: [
    { capability: 'ai.chat', implementation: 'qwen3.8b.local', model: 'qwen3:8b' },
    { capability: 'ai.chat', implementation: 'qwen3-vl.4b.local', model: 'qwen3-vl:4b', features: { vision: true } },
    { capability: 'compute.pair.control', implementation: 'exo.mlx.local', raw_path: '/private/tool' },
    { capability: 'ai.chat', implementation: 'qwen3.14b.local', model: 'https://secret.local/private' },
    null,
  ],
};
const proof = {
  org_id: ORG, status: 'done', implementation: 'qwen3.8b.local',
  metadata: { purpose: 'owner-device-test', device_id: device, expected_model: 'qwen3:8b' },
  output: { model: 'qwen3:8b', content: 'secret output must not leave Core' },
  ops_compute_leases: [{ node_id: device, status: 'done', completed_at: at(-10000) }],
};
const wf = (result, id) => result.workflows.find(x => x.id === id);

test('separates advertisement, matching stored lease and live routing, with no raw metadata', () => {
  const projected = projectDeviceLoadout(row, [proof], now);
  assert.deepEqual(projected.telemetry, { status: 'fresh', last_seen_at: at(-2000), age_seconds: 2, source: 'core_compute_last_seen' });
  assert.equal(projected.target, 'prime');
  assert.equal(projected.models.length, 2);
  assert.deepEqual(wf(projected, 'text_inference'), {
    id: 'text_inference', reported_installed: 'advertised', eligibility: 'eligible',
    verified_execution: { source: 'owner_device_test_completed_lease', model: 'qwen3:8b', completed_at: at(-10000) },
  });
  assert.deepEqual(wf(projected, 'vision_inference'), { id: 'vision_inference', reported_installed: 'advertised', eligibility: 'eligible', verified_execution: null });
  assert.deepEqual(wf(projected, 'pair_control'), { id: 'pair_control', reported_installed: 'advertised', eligibility: 'unknown', verified_execution: null });
  assert.equal(wf(projected, 'blender_render').reported_installed, 'unknown');
  assert.deepEqual(projected.hardware.gpus[0], { vendor: 'amd', model: 'Radeon 780M', memory: 'shared', dedicated_memory_bytes: null });
  assert.doesNotMatch(JSON.stringify(projected), /secret|mcen1|private|192\.168|raw_path|enrolled_trust/);
});

test('historical verification persists only when exact; stale/future/paused/untrusted is never eligible', () => {
  for (const [patch, state, stamp] of [
    [{ last_seen_at: at(-180000) }, 'offline', 'stale'],
    [{ last_seen_at: at(1000) }, 'unknown', 'unknown'],
    [{ last_seen_at: 'not-a-time' }, 'unknown', 'unknown'],
    [{ state: 'offline' }, 'offline', 'fresh'],
    [{ pair_cleanup_required: true }, 'paused', 'fresh'],
    [{ revoked_at: at(-1000) }, 'revoked', 'fresh'],
    [{ labels: {} }, 'online', 'fresh'],
  ]) {
    const projected = projectDeviceLoadout({ ...row, ...patch }, [proof], now);
    assert.equal(projected.state, state);
    assert.equal(projected.telemetry.status, stamp);
    assert.equal(wf(projected, 'text_inference').eligibility, 'ineligible');
    assert.ok(wf(projected, 'text_inference').verified_execution);
  }
  const failed = [
    { ...proof, output: { ...proof.output, fallback_from: 'other' } },
    { ...proof, ops_compute_leases: [{ ...proof.ops_compute_leases[0], node_id: 'node_' + 'b'.repeat(24) }] },
    { ...proof, ops_compute_leases: [{ ...proof.ops_compute_leases[0], completed_at: at(1000) }] },
    { ...proof, implementation: 'other' },
  ];
  assert.equal(wf(projectDeviceLoadout(row, failed, now), 'text_inference').verified_execution, null);
});

test('owner service verifies membership, pins reads to own org, masks failures and never reads enrollment', async () => {
  const calls = [];
  let ownerMember = true, failFeed = false, failNodes = false;
  const service = createDeviceService({ now: () => now, restImpl: async (url, options) => {
    calls.push(url);
    assert.equal(options?.method || 'GET', 'GET');
    if (url.startsWith('orgs?')) return { body: [{ id: ORG, enabled: true }] };
    if (url.startsWith('org_members?')) return { body: ownerMember ? [{ org_id: ORG }] : [] };
    assert.equal(new URLSearchParams(url.split('?')[1]).get('org_id'), 'eq.' + ORG);
    if (url.startsWith('ops_compute_nodes?')) {
      if (failNodes) throw new Error('token and https://private');
      return { body: [row, { ...row, org_id: other }] };
    }
    if (url.startsWith('ops_compute_tasks?')) {
      if (failFeed) throw new Error('secret');
      return { body: [proof] };
    }
    assert.fail('unexpected request ' + url);
  } });
  await assert.rejects(service.loadout({ org_id: ORG, query: 'anything' }, owner), { code: 'LOADOUT_INVALID' });
  await assert.rejects(service.loadout({ org_id: ORG }, { actor: { ...owner.actor, kind: 'member' } }), { code: 'DEVICE_OWNER_REQUIRED' });
  assert.deepEqual(calls, []);
  await assert.rejects(service.loadout({ org_id: other }, owner), { code: 'DEVICE_ORG_DENIED' });
  ownerMember = false;
  await assert.rejects(service.loadout({ org_id: ORG }, owner), { code: 'DEVICE_OWNER_REQUIRED' });
  ownerMember = true;
  const result = await service.loadout({ org_id: ORG }, owner);
  assert.equal(result.devices.length, 1);
  assert.equal(result.verification_feed, 'available');
  failFeed = true;
  const degraded = await service.loadout({ org_id: ORG }, owner);
  assert.equal(degraded.verification_feed, 'unavailable');
  assert.equal(wf(degraded.devices[0], 'text_inference').verified_execution, null);
  failNodes = true;
  await assert.rejects(service.loadout({ org_id: ORG }, owner), err => err.code === 'LOADOUT_UNAVAILABLE' && !/token|https/.test(err.message));
  assert.ok(DEVICE_TOOLS.find(t => t.name === 'core.compute.devices.loadout'));
});

test('existing owner MCP lists the read-only projection and stamps its signed org and actor', async t => {
  const { handleCoreMcp } = await import('../../workers/mccluster-mcp/src/mcp.js');
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const seen = [];
  let member = true;
  const name = 'core.compute.devices.loadout';
  const env = { SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture',
    CORE_BROKER_URL: 'https://broker.fixture.invalid', CORE_BROKER_TOKEN: 'fixture', CORE_EDGE_SIGNING_KEY: 'fixture' };
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('/orgs?')) return Response.json([{ id: ORG }]);
    if (String(url).includes('/org_members?')) return Response.json(member ? [{ org_id: ORG }] : []);
    assert.equal(String(url), 'https://broker.fixture.invalid/mcp');
    assert.ok(opts.headers['x-mccluster-signature']);
    const rpc = JSON.parse(new TextDecoder().decode(opts.body));
    seen.push(rpc);
    return Response.json({ jsonrpc: '2.0', id: 1, result: rpc.method === 'tools/list'
      ? { tools: [{ name }, { name: 'raw.shell' }] }
      : { content: [{ type: 'text', text: 'projection fixture' }] } });
  };
  const user = { id: owner.actor.user_id };
  const ask = (method, params) => handleCoreMcp(new Request('https://edge.fixture.invalid/v1/core/mcp', { method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), env, user);
  assert.deepEqual((await ask('tools/list', {})).body.result.tools, [{ name }]);
  assert.equal((await ask('tools/call', { name, arguments: { org_id: other }, _meta: { 'mccluster/actor': { user_id: other } } })).status, 200);
  assert.equal(seen.at(-1).params.arguments.org_id, ORG);
  assert.equal(seen.at(-1).params._meta['mccluster/actor'].user_id, user.id);
  member = false;
  assert.equal((await ask('tools/call', { name })).status, 403);
  assert.equal(seen.length, 2);
});
