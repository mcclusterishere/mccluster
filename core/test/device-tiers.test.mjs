import test from 'node:test';
import assert from 'node:assert/strict';
import { constrainScopedHeartbeat, deviceSummary, DEVICE_CHAT_IMPLEMENTATIONS } from '../src/compute/devices.mjs';
import { OWNER_MODELS, normalizeOwnerRoute } from '../src/compute/owner-routing.mjs';

const TIME = Date.parse('2026-11-29T20:00:00Z');
const chat = (implementation) => ({ capability: 'ai.chat', implementation, model: OWNER_MODELS[implementation], max_concurrency: 4 });
const scoped = (implementations) => ({ id: 'node_' + 'a'.repeat(32), labels: { enrollment_scope: { implementations }, enrollment_id: 'e1' } });

test('owner devices may advertise the standard or compact chat tier, and nothing else', () => {
  assert.deepEqual(DEVICE_CHAT_IMPLEMENTATIONS, ['qwen3.8b.local', 'qwen3.4b.local']);
  assert.equal(OWNER_MODELS['qwen3.4b.local'], 'qwen3:4b-instruct-2507-q4_K_M');
  const node = scoped(['qwen3.8b.local', 'qwen3.4b.local', 'exo.mlx.local']);
  const out = constrainScopedHeartbeat(node, { capabilities: [chat('qwen3.4b.local'), chat('qwen3.14b.local'), { capability: 'ai.image', implementation: 'qwen3.4b.local' }], maxLeases: 4 });
  assert.deepEqual(out.capabilities.map((entry) => [entry.capability, entry.implementation, entry.max_concurrency]), [['ai.chat', 'qwen3.4b.local', 1]]);
  assert.equal(out.maxLeases, 1);
  // A device enrolled before the compact tier existed keeps its original scope.
  assert.deepEqual(constrainScopedHeartbeat(scoped(['qwen3.8b.local']), { capabilities: [chat('qwen3.4b.local')] }).capabilities, []);
  assert.equal(normalizeOwnerRoute({ mode: 'node', node_id: 'node_' + 'b'.repeat(32), implementation: 'qwen3.4b.local' }).implementation, 'qwen3.4b.local');
});

test('a compact-tier device test passes only when Core leased it to that node and the output names the expected model', () => {
  const node = { id: 'node_' + 'a'.repeat(32), display_name: 'Hitman', state: 'online', last_seen_at: new Date(TIME).toISOString(), revoked_at: null,
    capabilities: [chat('qwen3.4b.local')], inventory: { platform: 'darwin', arch: 'arm64' }, labels: {}, load: {} };
  const test4b = (overrides = {}) => ({ id: 't1', status: 'done', metadata: { purpose: 'owner-device-test', device_id: node.id, expected_model: 'qwen3:4b-instruct-2507-q4_K_M' },
    output: { model: 'qwen3:4b-instruct-2507-q4_K_M', content: 'This worker can answer.' }, ops_compute_leases: [{ node_id: node.id, status: 'done', completed_at: new Date(TIME).toISOString() }], ...overrides });
  assert.equal(deviceSummary(node, [test4b()], TIME).state, 'test_passed');
  assert.equal(deviceSummary(node, [test4b({ output: { model: 'qwen3:8b', content: 'x' } })], TIME).test.passed, false, 'a different model never passes');
  assert.equal(deviceSummary(node, [test4b({ metadata: { purpose: 'owner-device-test', device_id: node.id, expected_model: 'llama3:70b' } , output: { model: 'llama3:70b', content: 'x' } })], TIME).test.passed, false, 'only owner device models count');
  assert.equal(deviceSummary(node, [test4b({ ops_compute_leases: [{ node_id: 'node_' + 'f'.repeat(32), status: 'done' }] })], TIME).test.passed, false, 'another node completing it does not count');
});
