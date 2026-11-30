import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// Proof for supabase/pending/ai_context_rnd_records_v1.sql on a disposable PGlite database. It never connects to
// canonical Supabase and never applies anything there.
//   PGLITE_MODULE_PATH=<pinned PGlite>/dist/index.js node scripts/ai-context-rnd-records-sql-check.mjs
// Base: the same stubs scripts/ai-context-workstreams-sql-check.mjs uses, then the canonical workstreams SQL, then
// this file (twice). Checks: the guard, privileges, owner-only access (staff, an agent, another org's owner and a
// non-member refused), create and partial edit, result vs release separation rules, evidence and private-path
// refusal, filters and counts, the three documented seed records, rollback refusal with data, then forced.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(`${root}/${file}`, 'utf8');
const WORKSTREAMS = 'supabase/migrations/20261124164529_ai_context_workstreams_v1.sql';
const PENDING = 'supabase/pending/ai_context_rnd_records_v1.sql';
const ROLLBACK = 'supabase/pending/ai_context_rnd_records_v1.rollback.sql';

const modulePath = process.env.PGLITE_MODULE_PATH;
if (!modulePath || !path.isAbsolute(modulePath)) throw Error('Set PGLITE_MODULE_PATH to pinned PGlite');
const { PGlite } = await import(pathToFileURL(modulePath));
const db = new PGlite();

const ORG = 'a0000000-0000-4000-8000-000000000001';
const OTHER_ORG = 'a0000000-0000-4000-8000-000000000002';
const OWNER = 'd0000000-0000-4000-8000-000000000001';
const STAFF = 'd0000000-0000-4000-8000-000000000002';
const STRANGER = 'd0000000-0000-4000-8000-000000000003';
const OWNER_PROV = { actor_kind: 'owner', actor_id: OWNER, actor_source: 'control-room' };
const J = (value) => JSON.stringify(value);

let checks = 0;
async function check(name, fn) {
  try { await fn(); checks += 1; } catch (error) { error.message = `[${name}] ${error.message}`; throw error; }
}
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
async function refused(promise, pattern, code) {
  await assert.rejects(promise, (error) => {
    assert.match(String(error.message), pattern);
    if (code && error.code) assert.equal(error.code, code);
    return true;
  });
}
async function asRole(role, fn) {
  await db.exec(`set role ${role}`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const upsert = (record, prov = OWNER_PROV, org = ORG) => asRole('service_role', () => one(
  'select public.ops_rnd_record_upsert($1::uuid,$2::jsonb,$3::jsonb) as r', [org, J(record), J(prov)])).then((row) => row.r);
const list = (filter = {}, prov = OWNER_PROV, org = ORG) => asRole('service_role', () => one(
  'select public.ops_rnd_record_list($1::uuid,$2::jsonb,$3::jsonb,100) as r', [org, J(prov), J(filter)])).then((row) => row.r);

await db.exec(`
  do $$ begin create role anon; create role authenticated; create role service_role; exception when duplicate_object then null; end $$;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  create table public.orgs(id uuid primary key, slug text not null, enabled boolean not null default true);
  create table public.org_members(org_id uuid not null references public.orgs(id) on delete cascade, profile_id uuid not null, role text not null default 'staff' check (role in ('owner', 'staff', 'viewer')), added_at timestamptz not null default now(), primary key (org_id, profile_id));
  create table public.ops_objectives(id uuid primary key default gen_random_uuid(), org_id uuid not null, name text not null, status text not null default 'active');
  create table public.ops_agent_jobs(id uuid primary key default gen_random_uuid(), org_id uuid not null, job_type text not null, status text not null default 'queued');
  create schema ai_context;
  revoke all on schema ai_context from public, anon, authenticated;
  grant usage on schema ai_context to service_role;
  create table ai_context.decisions (
    id uuid primary key default gen_random_uuid(), org_id uuid not null, title text not null, decision text not null,
    rationale_summary text, risk_class text not null default 'low', status text not null default 'proposed',
    proposed_by text, approved_by uuid, approved_at timestamptz, source_conversation_id uuid,
    source_message_ids uuid[] not null default '{}'::uuid[], supersedes_id uuid references ai_context.decisions(id) on delete set null,
    metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
  insert into public.orgs(id, slug, enabled) values ('${ORG}', 'mccluster', true), ('${OTHER_ORG}', 'tenant', true);
  insert into public.org_members(org_id, profile_id, role) values ('${ORG}', '${OWNER}', 'owner'), ('${ORG}', '${STAFF}', 'viewer'), ('${OTHER_ORG}', '${STRANGER}', 'owner');
`);

await check('guard refuses without workstreams', () => refused(db.exec(read(PENDING)), /needs ai_context_workstreams_v1/));
await db.exec('rollback').catch(() => {});
await db.exec(read(WORKSTREAMS));
await db.exec(read(PENDING));
await check('applies twice', () => db.exec(read(PENDING)));

for (const role of ['anon', 'authenticated', 'service_role']) {
  for (const privilege of ['select', 'insert', 'update', 'delete']) {
    await check(`${role} holds no ${privilege} on ai_context.rnd_records`, async () =>
      assert.equal((await one('select has_table_privilege($1,$2,$3) as ok', [role, 'ai_context.rnd_records', privilege])).ok, false));
  }
}
for (const role of ['anon', 'authenticated']) {
  await check(`${role} cannot execute the entry points`, async () => {
    assert.equal((await one(`select has_function_privilege($1,'public.ops_rnd_record_upsert(uuid,jsonb,jsonb)','execute') as ok`, [role])).ok, false);
    assert.equal((await one(`select has_function_privilege($1,'public.ops_rnd_record_list(uuid,jsonb,jsonb,integer)','execute') as ok`, [role])).ok, false);
  });
}

const base = { id: 'demo-flag', title: 'Demo feature flag', hypothesis: 'A flag lets us ship dark.', test_procedure: 'Toggle it.', expected_result: 'No user sees it.' };
await check('owner creates a record', async () => {
  const r = await upsert(base);
  assert.equal(r.created, true); assert.equal(r.record.result_status, 'pending'); assert.equal(r.record.release_status, 'not_released');
});
await check('member (viewer) is refused', () => refused(upsert(base, { actor_kind: 'owner', actor_id: STAFF }), /not an owner/, '42501'));
await check('member cannot list', () => refused(list({}, { actor_kind: 'owner', actor_id: STAFF }), /not an owner/, '42501'));
await check('agent is refused', () => refused(list({}, { actor_kind: 'agent', actor_id: 'agent-1' }), /owner-only/, '42501'));
await check('another org owner is refused here', () => refused(list({}, { actor_kind: 'owner', actor_id: STRANGER }), /not an owner/, '42501'));
await check('tenant org is outside authority', () => refused(list({}, { actor_kind: 'owner', actor_id: STRANGER }, OTHER_ORG), /outside Core authority/, '42501'));

await check('partial edit keeps other fields', async () => {
  const r = await upsert({ id: 'demo-flag', observed_result: 'Nobody saw it.', result_status: 'verified', evidence: [{ label: 'CI run', ref: 'https://github.com/mcclusterishere/mccluster/actions' }] });
  assert.equal(r.created, false); assert.equal(r.record.hypothesis, base.hypothesis); assert.equal(r.record.result_status, 'verified');
  assert.equal(r.record.release_status, 'not_released', 'a verified result does not ship the feature');
});
await check('verified needs observed result and evidence', () => refused(upsert({ id: 'bare', title: 'Bare', hypothesis: 'H', result_status: 'verified' }), /rnd_records_result_needs_evidence/));
await check('failed needs evidence too', () => refused(upsert({ id: 'bare2', title: 'Bare', hypothesis: 'H', result_status: 'failed', observed_result: 'It broke.' }), /rnd_records_result_needs_evidence/));
await check('released needs implementation', () => refused(upsert({ id: 'demo-flag', release_status: 'released' }), /rnd_records_release_needs_implementation/));
await check('implemented then released', async () => {
  const r = await upsert({ id: 'demo-flag', implementation_status: 'implemented', release_status: 'released' });
  assert.equal(r.record.release_status, 'released'); assert.equal(r.record.result_status, 'verified');
});
await check('a released feature can record a failed later experiment', async () => {
  const r = await upsert({ id: 'demo-flag', result_status: 'failed', observed_result: 'Rollout raised errors.' });
  assert.equal(r.record.result_status, 'failed'); assert.equal(r.record.release_status, 'released');
});
await check('private paths refused in text', () => refused(upsert({ ...base, id: 'p1', observed_result: 'see /Users/someone/clip.mov' }), /private filesystem path/));
await check('private paths refused as evidence', () => refused(upsert({ ...base, id: 'p2', evidence: [{ label: 'x', ref: 'file:///tmp/x' }] }), /private filesystem path|https link/));
await check('unknown evidence scheme refused', () => refused(upsert({ ...base, id: 'p3', evidence: [{ label: 'x', ref: 'ftp://host/x' }] }), /https link/));
await check('credentials refused', () => refused(upsert({ ...base, id: 'p4', decision: 'key ' + ['sk', 'ant', 'api03', 'A'.repeat(40)].join('-') }), /credential/));
await check('unknown field refused', () => refused(upsert({ ...base, id: 'p5', photo: 'x' }), /unknown field/));
await check('bad status refused', () => refused(upsert({ ...base, id: 'p6', result_status: 'shipped' }), /result_status must be one of/));

const seed = JSON.parse(read('docs/control-plane/rnd/seed-records.json'));
await check('documented seed records load', async () => {
  for (const record of seed.records) assert.equal((await upsert(record)).record.id, record.id);
});
await check('filters by result status and counts', async () => {
  const pending = await list({ result_status: 'pending' });
  assert.deepEqual(pending.records.map((r) => r.id), ['blender-to-ltx-shot-workflow']);
  const verified = await list({ result_status: 'verified' });
  assert.deepEqual(verified.records.map((r) => r.id), ['x5-face-voice-pilot']);
  const failed = await list({ result_status: 'failed' });
  assert.deepEqual(failed.records.map((r) => r.id), ['demo-flag']);
  const all = await list();
  assert.equal(all.total, 4); assert.equal(all.result_counts.inconclusive, 1);
  assert.equal((await list({ release_status: 'released' })).total, 1);
  assert.equal((await list({ q: 'ltx' })).total, 1);
});
await check('filter refuses unknown keys', () => refused(list({ owner: 'x' }), /filter accepts/));

await check('rollback refuses with data', () => refused(db.exec(read(ROLLBACK)), /holds records/));
await db.exec('rollback').catch(() => {});
await check('forced rollback drops only R&D objects', async () => {
  await db.exec(`set mccluster.rnd_rollback_force = 'on'; ${read(ROLLBACK)}`);
  assert.equal((await one(`select to_regclass('ai_context.rnd_records') as t`)).t, null);
  assert.notEqual((await one(`select to_regclass('ai_context.workstreams') as t`)).t, null);
});
await check('re-applies after rollback', () => db.exec(read(PENDING)));

console.log(JSON.stringify({ ok: true, checks, pending: PENDING }));
