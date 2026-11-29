import { createHash } from 'node:crypto';
import { rest } from '../supabase.mjs';

/* ONTOLOGY REFRESH — one incremental, coalesced refresh of the ontology graph for one org.
 *
 * Triggers: the hourly timer (seed-ontology-refresh.mjs) and the owner's manual refresh
 * (POST /v1/ai/ontology-refresh). Nothing else enqueues this job; in particular no other Core job
 * fans out into it. The SQL contract is supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.sql:
 * it hashes the ontology inputs, skips when they are unchanged, tries (never waits for) a per-org lock,
 * and on failure keeps its cursor so the retry resumes. */

export const ONTOLOGY_REFRESH_JOB_TYPE = 'ontology_refresh';
export const ONTOLOGY_REFRESH_TRIGGERS = new Set(['hourly', 'manual']);

/* The job id for an hourly slot. Two timers firing in the same hour (a restart, Persistent=true catch-up)
 * name the same row, and the enqueue ignores the duplicate. */
export function hourlyJobId(orgId, at = new Date()) {
  const slot = new Date(at);
  slot.setUTCMinutes(0, 0, 0);
  const hex = createHash('sha256').update(`ontology_refresh:hourly:${orgId}:${slot.toISOString()}`).digest('hex');
  // RFC 4122 shape (version 5 nibble, variant 10xx) so it is a valid uuid column value
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function ontologyRefreshRequest(job) {
  const orgId = String(job?.org_id || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw new Error('ontology_refresh requires org_id');
  const trigger = String(job?.input?.trigger || 'hourly');
  if (!ONTOLOGY_REFRESH_TRIGGERS.has(trigger)) throw new Error(`ontology_refresh trigger must be hourly or manual, got ${trigger}`);
  // only the owner's manual refresh may force a run over unchanged input
  const force = trigger === 'manual' && job?.input?.force === true;
  return { p_org: orgId, p_trigger: trigger, p_force: force, p_job_id: job?.id || null };
}

export async function ontologyRefresh(job, { call = rest } = {}) {
  const request = ontologyRefreshRequest(job);
  const { body: result } = await call('rpc/ops_ontology_refresh_incremental_service', {
    method: 'POST',
    body: JSON.stringify(request),
  });
  const status = result?.status;
  if (status === 'failed') {
    // the cursor was not advanced; throwing lets the runner retry, and the retry resumes from the same cursor
    throw new Error(`ontology refresh failed: ${String(result?.error || 'unknown error').slice(0, 300)}`);
  }
  if (!['applied', 'unchanged', 'busy'].includes(status)) {
    throw new Error(`ontology refresh returned an unexpected result: ${JSON.stringify(result).slice(0, 300)}`);
  }
  const summary = status === 'busy'
    ? 'Ontology refresh already running for this org; this trigger coalesced into it'
    : status === 'unchanged'
      ? `Ontology inputs unchanged (${result.objects} objects, ${result.links} links); nothing written`
      : `Ontology refreshed in ${result.runtime_ms} ms: ${result.result?.objects?.new ?? 0} new, ${result.result?.objects?.changed ?? 0} changed, ${result.result?.objects?.removed ?? 0} removed objects; lag ${result.lag_seconds ?? 'n/a'} s (${result.lag_basis || 'n/a'})`;
  return {
    executor: 'ontology_refresh:v1',
    summary,
    status,
    trigger: request.p_trigger,
    forced: request.p_force,
    runtime_ms: result.runtime_ms ?? null,
    lag_seconds: result.lag_seconds ?? null,
    lag_basis: result.lag_basis ?? null,
    input_watermark: result.input_watermark ?? null,
    objects: result.objects ?? null,
    links: result.links ?? null,
    refresh: result.result ?? null,
  };
}
