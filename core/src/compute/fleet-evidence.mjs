const NODE = /^node_[a-f0-9]{24,64}$/;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:?\d\d)$/;
const ALLOWED = new Set(['ai.chat','compute.pair.control','media.render','media.transcribe','code.build']);
export const FLEET_OWNED_REPO = 'mcclusterishere/mccluster';
export const FLEET_BASELINE = 'refs/remotes/origin/main';
export const fleetEvidenceEnabled = env => env.MCCLUSTER_FLEET_EVIDENCE === 'staging';

function timestamp(value, now) {
  const at = typeof value === 'string' && TIME.test(value) ? Date.parse(value) : NaN;
  return Number.isFinite(at) && at <= now ? at : null;
}
function iso(at) { return at == null ? null : new Date(at).toISOString(); }
function label(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9 -]{0,31}$/.test(value)
    && !/^(?:sk-|gh[porsu]-|xox|token|secret)/i.test(value) ? value : null;
}
function count(n) { return Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000; }

export function normalizeFleetGit(value, now) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const allowed = ['repo','baseline_ref','baseline_sha','head_sha','ahead','behind','collected_at'];
  if (!Object.keys(value).every(key => allowed.includes(key)) || value.repo !== FLEET_OWNED_REPO ||
      value.baseline_ref !== FLEET_BASELINE || !SHA.test(value.baseline_sha || '') || !SHA.test(value.head_sha || '') ||
      value.baseline_sha.length !== value.head_sha.length || !count(value.ahead) || !count(value.behind) ||
      ((value.baseline_sha === value.head_sha) !== (value.ahead === 0 && value.behind === 0))) return null;
  const seen = timestamp(value.collected_at, now);
  if (seen == null) return null;
  return { repo: FLEET_OWNED_REPO, baseline_ref: FLEET_BASELINE, baseline_kind: 'local_tracking_ref_not_remote_verified',
    baseline_sha: value.baseline_sha, head_sha: value.head_sha, ahead: value.ahead, behind: value.behind, collected_at: iso(seen),
    freshness: now - seen < 5 * 60_000 ? 'fresh' : 'stale', provenance: 'signed_worker_report' };
}
export function fleetGitForSignedHeartbeat(value, now) {
  const normalized = normalizeFleetGit(value, now);
  if (!normalized || normalized.freshness !== 'fresh') return null;
  const { baseline_kind, freshness, provenance, ...wire } = normalized;
  return wire;
}
export function uniqueOwnedFleetNodes(rows, org) {
  if (!Array.isArray(rows)) return [];
  const counts = new Map();
  for (const row of rows) if (row?.org_id === org && NODE.test(row?.id || '')) counts.set(row.id, (counts.get(row.id) || 0) + 1);
  return rows.filter(row => row?.org_id === org && counts.get(row?.id) === 1 &&
    row.labels?.enrolled_trust === 'owned').slice(0, 24);
}
export function projectFleetMachine(node, rows, org, now) {
  const last = timestamp(node.last_seen_at, now);
  const status = node.revoked_at || node.state === 'revoked' ? 'revoked'
    : ['draining','quarantined'].includes(node.state) || node.pair_cleanup_required ? 'paused'
    : node.state === 'offline' || last != null && now - last >= 180_000 ? 'offline'
    : node.state === 'online' && last != null ? 'online' : 'unknown';
  const git = normalizeFleetGit(node.inventory?.runtime?.fleet_git_evidence, now);
  const matches = (Array.isArray(rows) ? rows : []).filter(row => {
    const task = row?.ops_compute_tasks;
    return NODE.test(row?.node_id || '') && row.status === 'done' && UUID.test(row.id || '') && UUID.test(row.task_id || '') &&
      task?.org_id === org && task.id === row.task_id && task.status === 'done' && timestamp(row.completed_at, now) != null;
  });
  const receipts = [];
  for (const row of matches.filter(candidate => candidate.node_id === node.id)) {
    if (matches.some(other => other.id !== row.id && other.task_id === row.task_id) ||
        matches.some(other => other.id === row.id && (other.node_id !== row.node_id || other.task_id !== row.task_id || other.completed_at !== row.completed_at || other.ops_compute_tasks.capability !== row.ops_compute_tasks.capability)) ||
        receipts.some(r => r.receipt_id === row.id)) continue;
    receipts.push({ receipt_id: row.id, task_id: row.task_id, result: 'completed', completed_at: iso(timestamp(row.completed_at, now)),
      capability: ALLOWED.has(row.ops_compute_tasks.capability) ? row.ops_compute_tasks.capability : 'other',
      provenance: 'persisted_compute_lease' });
  }
  receipts.sort((a,b) => b.completed_at.localeCompare(a.completed_at));
  return { node_id: node.id, display_name: label(node.display_name), state: status, last_seen_at: iso(last),
    git_status: git?.freshness || 'unknown', git, receipt_feed: Array.isArray(rows) ? 'available' : 'unavailable',
    receipts: receipts.slice(0, 8) };
}
