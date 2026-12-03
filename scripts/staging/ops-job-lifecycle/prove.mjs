import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const url = process.env.MCCLUSTER_PGLITE_ENTRY
  ? pathToFileURL(process.env.MCCLUSTER_PGLITE_ENTRY).href : '@electric-sql/pglite';
const { PGlite } = await import(url);
const db = new PGlite();
const dir = new URL('./', import.meta.url);
const install = await readFile(new URL('prototype.sql', dir), 'utf8');
const rollback = await readFile(new URL('rollback.sql', dir), 'utf8');
const canonical = await readFile(new URL('../../../supabase/migrations/20260919053445_operational_ontology_v1.sql', dir), 'utf8');
const start = canonical.indexOf('create table if not exists public.ops_objectives');
const end = canonical.indexOf('create table if not exists public.ops_ontology_types');
assert.ok(start >= 0 && end > start);
const org = '00000000-0000-4000-8000-000000000001';
const foreign = '00000000-0000-4000-8000-000000000002';
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const job = id(10), old = id(11), quarantine = id(12), canceled = id(13), blocked = id(14);
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const transition = (key, status, attempts, lease = null) => db.query(
  'update public.ops_agent_jobs set status=$2, attempts=$3, locked_by=$4, locked_at=clock_timestamp(), updated_at=clock_timestamp() where id=$1 and org_id=$5',
  [key,status,attempts,lease,org]);
const attempts = (key) => rows(
  'select * from ops_job_lifecycle_stage.attempts where org_id=$1 and job_id=$2 order by claimed_at,attempt_id',[org,key]);
const phase = async (key, lease, value, workspace = org) => (await rows(
  'select ops_job_lifecycle_stage.record_execution($1,$2,$3,$4) as receipt',
  [workspace,key,lease,value]))[0].receipt;

try {
  await db.exec('create role anon; create role authenticated; create role service_role;');
  await db.exec(canonical.slice(start, end));
  await db.query('insert into public.ops_agent_jobs(id,org_id,job_type,status,locked_by,attempts) values ($1,$2,$3,$4,$5,1)', [old,org,'fixture','running','legacy']);
  await assert.rejects(db.exec(install), /staging guard failed/);
  await db.exec("rollback; set mcccluster.staging_job_lifecycle = 'disposable';");
  await db.exec(install);
  assert.deepEqual(await attempts(old), []);
  for (const key of [job, quarantine, canceled, blocked]) {
    await db.query("insert into public.ops_agent_jobs(id,org_id,job_type) values ($1,$2,'fixture')",[key,org]);
  }

  // DAG wait refunds the scheduler count. Claim and heartbeat are NOT start.
  await transition(job, 'running', 1, 'deferred');
  await db.query('update public.ops_agent_jobs set locked_at=clock_timestamp(),updated_at=clock_timestamp() where id=$1',[job]);
  assert.equal((await attempts(job))[0].execution_started_at, null);
  await transition(job, 'queued', 0);
  assert.ok((await attempts(job))[0].lease_closed_at);
  assert.equal((await attempts(job))[0].execution_ended_at, null);

  await transition(job, 'running', 1, 'first-real-run');
  assert.equal(await phase(job, 'deferred', 'start'), null);
  assert.equal(await phase(job, 'first-real-run', 'start', foreign), null);
  assert.equal(await phase(job, 'first-real-run', 'end'), null);
  const first = await phase(job, 'first-real-run', 'start');
  assert.ok(first);
  const oldStart = (await attempts(job))[1].execution_started_at;
  assert.equal(await phase(job, 'first-real-run', 'start'), first);
  assert.deepEqual((await attempts(job))[1].execution_started_at, oldStart);
  assert.equal(await phase(job, 'first-real-run', 'end'), first);
  const oldEnd = (await attempts(job))[1].execution_ended_at;
  assert.equal(await phase(job, 'first-real-run', 'end'), first);
  assert.deepEqual((await attempts(job))[1].execution_ended_at, oldEnd);
  await transition(job, 'queued', 1); // retry/backoff is a separate interval
  await db.query('select pg_sleep(0.03)');

  await transition(job, 'running', 2, 'expired-run');
  assert.ok(await phase(job, 'expired-run', 'start'));
  await transition(job, 'queued', 2); // lease recovery; exact execution end is unknown
  assert.equal(await phase(job, 'expired-run', 'end'), null);
  await transition(job, 'running', 3, 'final');
  const final = await phase(job, 'final', 'start');
  assert.ok(final && final !== first);
  assert.ok(await phase(job, 'final', 'end'));
  await transition(job, 'done', 3);

  const seen = await attempts(job);
  assert.equal(new Set(seen.map((a) => a.attempt_id)).size, 4);
  assert.deepEqual(seen.map((a) => a.scheduler_attempt), [1,1,2,3]);
  assert.deepEqual(seen.map((a) => a.next_queue_status), ['queued','queued','queued','done']);
  assert.equal(seen[2].execution_ended_at, null);
  const proofTimes = (await rows(`select sum(extract(epoch from execution_ended_at-execution_started_at))::float8 as recorded_runs,
    extract(epoch from max(execution_ended_at)-min(execution_started_at))::float8 as envelope
    from ops_job_lifecycle_stage.attempts where job_id=$1`,[job]))[0];
  assert.ok(proofTimes.envelope > proofTimes.recorded_runs, 'retry/backoff is not summed executor time');

  await transition(old, 'done', 1);
  assert.deepEqual(await attempts(old), [], 'pre-install running job has no invented attempt');
  await transition(quarantine, 'failed', 0);
  await transition(canceled, 'canceled', 0);
  await transition(blocked, 'running', 1, 'blocked');
  await transition(blocked, 'failed', 0);
  assert.equal((await attempts(blocked))[0].execution_started_at, null);
  const terminals = await rows('select * from ops_job_lifecycle_stage.terminals where org_id=$1 order by job_id',[org]);
  assert.deepEqual(terminals.map((t) => t.first_terminal_status), ['done','done','failed','canceled','failed']);
  await db.query('update public.ops_agent_jobs set updated_at=clock_timestamp() where id=$1',[job]);
  assert.deepEqual(await rows('select * from ops_job_lifecycle_stage.terminals where org_id=$1 order by job_id',[org]), terminals);

  for (const role of ['anon','authenticated']) {
    await db.exec('set role ' + role);
    await assert.rejects(attempts(job), /permission denied/);
    await assert.rejects(phase(job, 'final', 'start'), /permission denied/);
    await db.exec('reset role');
  }
  await transition(job, 'queued', 3);
  await transition(job, 'running', 4, 'service-only-hook');
  await db.exec('set role service_role');
  await assert.rejects(attempts(job), /permission denied/);
  assert.ok(await phase(job, 'service-only-hook', 'start'));
  await db.exec('reset role');

  await db.exec(rollback);
  assert.equal((await rows("select to_regnamespace('ops_job_lifecycle_stage') as stage"))[0].stage,null);
  assert.equal((await rows('select count(*)::int as n from public.ops_agent_jobs'))[0].n,5);
  assert.equal((await rows("select relrowsecurity from pg_class where oid='public.ops_agent_jobs'::regclass"))[0].relrowsecurity,true);
  await db.exec(install);
  assert.deepEqual(await attempts(job), []);
  await db.exec(rollback);
  console.log(JSON.stringify({ok:true, engine:(await rows('select version() as version'))[0].version,
    confirmed:['guard','claim identity','dependency refund','heartbeat ignored','exact lease and tenant','idempotent executor boundaries','retry/backoff separation','stale closure with unknown execution end','terminal transitions','legacy unknown','role denial','rollback','reinstall']}));
} finally { await db.close(); }
