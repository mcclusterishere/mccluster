import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ontologyRefresh, ontologyRefreshRequest, hourlyJobId } from '../src/executors/ontology-refresh.mjs';
import { seedOntologyRefresh } from '../src/seed-ontology-refresh.mjs';

const ORG = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const SQL = readFileSync(new URL('../../supabase/pending/20261129020000_ops_ontology_refresh_incremental_v1.sql', import.meta.url), 'utf8');

const fakeCall = (result, seen = []) => async (path, init) => { seen.push({ path, body: JSON.parse(init.body) }); return { body: result }; };

test('hourly job ids are stable within an hour, differ across hours and orgs, and are valid uuids', () => {
  const a = hourlyJobId(ORG, new Date('2026-11-29T05:01:00Z'));
  const b = hourlyJobId(ORG, new Date('2026-11-29T05:59:59Z'));
  const c = hourlyJobId(ORG, new Date('2026-11-29T06:00:00Z'));
  const d = hourlyJobId(OTHER, new Date('2026-11-29T05:01:00Z'));
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(a, d);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('only the manual trigger may force, and unknown triggers are refused', () => {
  assert.equal(ontologyRefreshRequest({ org_id: ORG, input: { trigger: 'hourly', force: true } }).p_force, false);
  assert.equal(ontologyRefreshRequest({ org_id: ORG, input: { trigger: 'manual', force: true } }).p_force, true);
  assert.throws(() => ontologyRefreshRequest({ org_id: ORG, input: { trigger: 'after_every_job' } }), /hourly or manual/);
  assert.throws(() => ontologyRefreshRequest({ input: { trigger: 'hourly' } }), /org_id/);
});

test('applied, unchanged and busy complete; failed throws so the runner retries from the same cursor', async () => {
  const seen = [];
  const applied = await ontologyRefresh({ id: 'j1', org_id: ORG, input: { trigger: 'hourly' } },
    { call: fakeCall({ status: 'applied', runtime_ms: 12, lag_seconds: 3.5, lag_basis: 'observed_at', objects: 18, links: 22, result: { objects: { new: 1, changed: 2, removed: 0 } } }, seen) });
  assert.equal(applied.status, 'applied');
  assert.equal(applied.runtime_ms, 12);
  assert.equal(applied.lag_seconds, 3.5);
  assert.equal(seen[0].path, 'rpc/ops_ontology_refresh_incremental_service');
  assert.deepEqual(seen[0].body, { p_org: ORG, p_trigger: 'hourly', p_force: false, p_job_id: 'j1' });

  const unchanged = await ontologyRefresh({ org_id: ORG, input: {} }, { call: fakeCall({ status: 'unchanged', objects: 18, links: 22, runtime_ms: 2 }) });
  assert.match(unchanged.summary, /nothing written/);
  const busy = await ontologyRefresh({ org_id: ORG, input: { trigger: 'manual' } }, { call: fakeCall({ status: 'busy', coalesced: true }) });
  assert.match(busy.summary, /coalesced/);

  await assert.rejects(ontologyRefresh({ org_id: ORG, input: {} }, { call: fakeCall({ status: 'failed', error: 'XX000: boom' }) }), /ontology refresh failed: XX000: boom/);
  await assert.rejects(ontologyRefresh({ org_id: ORG, input: {} }, { call: fakeCall(null) }), /unexpected result/);
});

test('the hourly seed skips while a refresh is pending and names the hour slot otherwise', async () => {
  const enqueued = [];
  const deps = {
    hasPendingJob: async () => false,
    enqueueJob: async (row) => { enqueued.push(row); return { id: row.jobId }; },
  };
  const now = new Date('2026-11-29T05:07:00Z');
  const first = await seedOntologyRefresh({ orgId: ORG, now, deps });
  assert.equal(first.seeded, true);
  assert.equal(enqueued[0].jobId, hourlyJobId(ORG, now));
  assert.equal(enqueued[0].jobType, 'ontology_refresh');
  assert.equal(enqueued[0].input.trigger, 'hourly');
  const skipped = await seedOntologyRefresh({ orgId: ORG, now, deps: { ...deps, hasPendingJob: async () => true } });
  assert.deepEqual(skipped, { seeded: false, reason: 'already_pending' });
  assert.equal(enqueued.length, 1);
});

test('no other executor enqueues ontology_refresh (no fan-out from every Core job)', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../src/executors/', import.meta.url);
  for (const file of readdirSync(dir)) {
    if (file === 'ontology-refresh.mjs') continue;
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.ok(!/ontology_refresh/.test(text), `${file} must not enqueue ontology_refresh`);
  }
  const runner = readFileSync(new URL('../src/runner.mjs', import.meta.url), 'utf8');
  assert.equal((runner.match(/ontology_refresh/g) || []).length, 1, 'runner only registers the executor');
});

test('the SQL contract tries the lock, keeps the cursor on failure, and is service-role only', () => {
  assert.match(SQL, /pg_try_advisory_xact_lock/);
  assert.doesNotMatch(SQL, /perform pg_advisory_xact_lock/);
  assert.match(SQL, /exception when others then[\s\S]*v_status := 'failed'/);
  assert.match(SQL, /grant execute on function public\.ops_ontology_refresh_incremental_service\(uuid, text, boolean, uuid\) to service_role/);
  assert.match(SQL, /revoke all on function public\.ops_ontology_refresh_incremental_service\(uuid, text, boolean, uuid\) from public, anon, authenticated/);
});

test('the timer runs hourly and the seed is the only thing it starts', () => {
  const timer = readFileSync(new URL('../systemd/mccluster-core-ontology-refresh.timer', import.meta.url), 'utf8');
  const service = readFileSync(new URL('../systemd/mccluster-core-ontology-refresh.service', import.meta.url), 'utf8');
  assert.match(timer, /^OnCalendar=hourly$/m);
  assert.match(timer, /^Unit=mccluster-core-ontology-refresh\.service$/m);
  assert.match(service, /ExecStart=\/usr\/bin\/node \/opt\/mccluster\/core\/src\/seed-ontology-refresh\.mjs/);
});
