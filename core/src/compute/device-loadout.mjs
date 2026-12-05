import { OWNER_MODELS, ownerComputeTarget, ownerTargetReady } from './owner-routing.mjs';

export const LOADOUT_HEARTBEAT_TTL_MS = 180_000;
const WORKFLOWS = ['text_inference', 'vision_inference', 'pair_control', 'blender_render', 'unreal_render', 'transcription'];
const known = (value, values) => values.includes(value) ? value : 'unknown';
const list = data => Array.isArray(data) ? data : [];
const asNumber = (n, max = Number.MAX_SAFE_INTEGER) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= max ? n : null;
const instant = (value, now) => {
  const at = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(at) && at <= now ? new Date(at).toISOString() : null;
};
const publicLabel = (name, max = 48) => typeof name === 'string' && name.length <= max &&
  /^[A-Za-z\d][A-Za-z\d ()+ -]*$/.test(name) && !/^(?:sk-|gh[porsu]-|xox[a-z]-|token|secret|key[ -])/i.test(name)
  ? name : null;
const emptyWorkflow = id => ({ id, reported_installed: 'unknown', verified_execution: null, eligibility: 'unknown' });

export function projectDeviceLoadout(node, tests, now = Date.now()) {
  const inv = node.inventory || {};
  const runtime = inv.runtime || {};
  const seen = instant(node.last_seen_at, now);
  const age = seen ? now - Date.parse(seen) : null;
  const telemetry = age == null ? 'unknown' : age < LOADOUT_HEARTBEAT_TTL_MS ? 'fresh' : 'stale';
  const lifecycle = known(node.state, ['online', 'offline', 'draining', 'quarantined', 'revoked']);
  const trust = node.labels?.enrolled_trust === 'owned';
  const state = node.revoked_at || lifecycle === 'revoked' ? 'revoked'
    : node.pair_cleanup_required || ['draining', 'quarantined'].includes(lifecycle) ? 'paused'
    : lifecycle === 'offline' || telemetry === 'stale' ? 'offline'
    : telemetry === 'fresh' && lifecycle === 'online' ? 'online' : 'unknown';
  const target = ownerComputeTarget(node);
  const raw = list(node.capabilities);
  const advertised = raw.filter(c => c?.capability === 'ai.chat' && Object.hasOwn(OWNER_MODELS, c.implementation) &&
    OWNER_MODELS[c.implementation] === c.model);
  const models = Object.entries(OWNER_MODELS).flatMap(([implementation, model]) => {
    const matches = advertised.filter(row => row.implementation === implementation);
    if (!matches.length) return [];
    return [{ model, implementation, advertised_by_node: true,
      vision_advertised: matches.some(c => c.features?.vision === true),
      eligibility: state !== 'online' || !trust || !target ? 'ineligible'
        : ownerTargetReady({ ...node, capabilities: advertised }, target, implementation, now) ? 'eligible' : 'ineligible' }];
  });

  // Only the established owner-device test is independently evidenced here.
  // A stored completion on a different worker, or an adapter fallback, does not count.
  const completion = list(tests).flatMap(t => {
    if (t?.metadata?.purpose !== 'owner-device-test' || t.metadata.device_id !== node.id ||
      t.status !== 'done' || t.implementation !== 'qwen3.8b.local' ||
      t.metadata.expected_model !== 'qwen3:8b' || t.output?.model !== 'qwen3:8b' ||
      t.output?.fallback_from || typeof t.output?.content !== 'string' || !t.output.content.trim()) return [];
    const matching = list(t.ops_compute_leases).filter(l => l?.status === 'done');
    if (matching.length !== 1 || matching[0].node_id !== node.id) return [];
    const at = instant(matching[0].completed_at, now);
    return at ? [{ source: 'owner_device_test_completed_lease', model: 'qwen3:8b', completed_at: at }] : [];
  }).sort((a, b) => b.completed_at.localeCompare(a.completed_at))[0] || null;

  const pair = raw.some(c => c?.capability === 'compute.pair.control' && c.implementation === 'exo.mlx.local');
  const workflows = WORKFLOWS.map(id => {
    const row = emptyWorkflow(id);
    const selected = id === 'text_inference' ? models : id === 'vision_inference' ? models.filter(m => m.vision_advertised) : [];
    if (selected.length || (id === 'pair_control' && pair)) row.reported_installed = 'advertised';
    if (selected.length) row.eligibility = selected.some(m => m.eligibility === 'eligible') ? 'eligible' : 'ineligible';
    if (id === 'text_inference') row.verified_execution = completion;
    return row;
  });
  return {
    node_id: /^node_[a-f0-9]{24,64}$/.test(node.id || '') ? node.id : null,
    display_name: publicLabel(node.display_name), state, trusted_enrollment: trust,
    target: target || null,
    telemetry: { status: telemetry, last_seen_at: seen, age_seconds: age == null ? null : Math.floor(age / 1000), source: 'core_compute_last_seen' },
    hardware: {
      platform: known(inv.platform, ['win32', 'darwin', 'linux']), architecture: known(inv.arch, ['x64', 'arm64', 'ia32']),
      cpu_count: asNumber(inv.cpu_count, 4096), memory_bytes: asNumber(inv.memory_bytes), disk_free_bytes: asNumber(inv.disk_free_bytes),
      memory_architecture: known(runtime.memory_architecture, ['unified', 'dedicated', 'shared']),
      reported_hardware_mode: known(runtime.hardware_mode, ['gpu-verified', 'gpu-present-unverified', 'cpu-only']),
      gpus: list(inv.gpus).slice(0, 8).map(gpu => ({
        vendor: known(String(gpu?.vendor || '').toLowerCase(), ['apple', 'amd', 'nvidia', 'intel']),
        model: publicLabel(gpu?.model), memory: known(gpu?.memory, ['shared', 'dedicated']),
        dedicated_memory_bytes: gpu?.memory === 'dedicated' ? asNumber(gpu.vram_bytes) : null,
      })),
    },
    models, workflows,
  };
}
