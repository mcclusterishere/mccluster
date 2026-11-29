import { enqueueJob, hasPendingJob, houseOrgId } from './supabase.mjs';
import { hourlyJobId, ONTOLOGY_REFRESH_JOB_TYPE } from './executors/ontology-refresh.mjs';

/* Hourly seed for the incremental ontology refresh (mccluster-core-ontology-refresh.timer).
 * At most one job per org per hour: a pending refresh skips the seed, and the hour-slot job id makes a
 * second seed in the same hour a no-op insert. */

function log(event, detail = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), event, ...detail }));
}

export async function seedOntologyRefresh({ orgId, now = new Date(), deps = { enqueueJob, hasPendingJob } } = {}) {
  if (!orgId) throw new Error('org id is required');
  if (await deps.hasPendingJob({ orgId, jobType: ONTOLOGY_REFRESH_JOB_TYPE, targetId: orgId })) {
    return { seeded: false, reason: 'already_pending' };
  }
  const jobId = hourlyJobId(orgId, now);
  const job = await deps.enqueueJob({
    jobId,
    orgId,
    jobType: ONTOLOGY_REFRESH_JOB_TYPE,
    targetType: 'organization',
    targetId: orgId,
    priority: 20,
    maxAttempts: 3,
    input: { trigger: 'hourly', requested_by: 'mccluster-core-ontology-refresh.timer', requested_at: now.toISOString() },
  });
  // enqueueJob returns the existing row when this hour's id is already taken
  return { seeded: true, job_id: job?.id || jobId, slot_job_id: jobId };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  (async () => {
    const orgId = String(process.env.MCCLUSTER_ORG_ID || '').trim() || await houseOrgId();
    const result = await seedOntologyRefresh({ orgId });
    log(result.seeded ? 'ontology_refresh_seeded' : 'ontology_refresh_seed_skipped', result);
  })().catch((error) => {
    log('ontology_refresh_seed_failed', { message: error.message });
    process.exitCode = 1;
  });
}
