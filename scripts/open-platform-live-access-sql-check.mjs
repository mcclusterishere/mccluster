// Disposable PGlite check for supabase/migrations/20261205015304_open_platform_live_access_v1.sql
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modulePath = process.env.PGLITE_MODULE_PATH;
if (!modulePath || !path.isAbsolute(modulePath)) {
  throw new Error('Set PGLITE_MODULE_PATH to the pinned local PGlite module.');
}

const { PGlite } = await import(pathToFileURL(modulePath));
const db = new PGlite();

const MEMBER = '00000000-0000-4000-8000-0000000000a1';
const GRANTEE = '00000000-0000-4000-8000-0000000000b2';
const OWNER = '00000000-0000-4000-8000-000000000003';
const NO_MUID = '00000000-0000-4000-8000-000000000099';

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create table public.m_auth_user_links(auth_user_id uuid, m_uid uuid, is_primary boolean);
    create table public.action_cohorts(id uuid primary key, status text);
    create table public.action_cohort_members(m_uid uuid, cohort_id uuid);
    create table public.org_members(org_id uuid, profile_id uuid);
    create table public.network_live_host_grants(
      m_uid uuid, basis text, cohort_id uuid, org_id uuid,
      allowed_categories text[], max_stage_seats smallint,
      support_allowed boolean, status text, starts_at timestamptz, expires_at timestamptz
    );
    create or replace function public.current_m_uid() returns uuid language sql stable as $$
      select m_uid from public.m_auth_user_links where auth_user_id = auth.uid() and is_primary = true limit 1
    $$;
    create or replace function public.eu_is_admin() returns boolean language sql stable as $$
      select auth.uid() = '${OWNER}'::uuid
    $$;
    insert into public.m_auth_user_links values
      ('${MEMBER}', '11111111-1111-4111-8111-1111111111a1', true),
      ('${GRANTEE}', '11111111-1111-4111-8111-1111111111b2', true),
      ('${OWNER}', '11111111-1111-4111-8111-111111111103', true);
    insert into public.action_cohorts values ('22222222-2222-4222-8222-222222222222', 'active');
    insert into public.action_cohort_members values ('11111111-1111-4111-8111-1111111111b2', '22222222-2222-4222-8222-222222222222');
    insert into public.network_live_host_grants values (
      '11111111-1111-4111-8111-1111111111b2', 'cohort',
      '22222222-2222-4222-8222-222222222222', null,
      array['music'], 4, false, 'active', now() - interval '1 hour', null
    );
  `);

  const sql = fs.readFileSync(
    path.join(root, 'supabase/migrations/20261205015304_open_platform_live_access_v1.sql'),
    'utf8'
  );
  await db.exec(sql);

  const ask = async (sub) => {
    await db.query('select set_config($1, $2, false)', ['request.jwt.claim.sub', sub || '']);
    const r = await db.query('select public.live_host_context() as c');
    return r.rows[0].c;
  };

  const anonCtx = await ask('');
  assert.equal(anonCtx.can_host, false);
  assert.equal(anonCtx.basis, 'none');

  const noMuidCtx = await ask(NO_MUID);
  assert.equal(noMuidCtx.can_host, false);
  assert.equal(noMuidCtx.basis, 'none');

  const memberCtx = await ask(MEMBER);
  assert.equal(memberCtx.can_host, true);
  assert.equal(memberCtx.basis, 'member');
  assert.equal(memberCtx.max_stage_seats, 1);
  assert.deepEqual(memberCtx.allowed_categories, ['music', 'build', 'learn', 'field', 'forum']);

  const grantCtx = await ask(GRANTEE);
  assert.equal(grantCtx.can_host, true);
  assert.equal(grantCtx.basis, 'grant');
  assert.equal(grantCtx.max_stage_seats, 4);
  assert.deepEqual(grantCtx.allowed_categories, ['music']);

  const ownerCtx = await ask(OWNER);
  assert.equal(ownerCtx.can_host, true);
  assert.equal(ownerCtx.basis, 'owner');
  assert.equal(ownerCtx.max_stage_seats, 8);

  await assert.rejects(
    async () => { await db.exec('begin; set local role anon; select public.live_host_context(); commit;'); },
    /permission denied/i
  );
  await db.exec('rollback;');

  console.log(JSON.stringify({ suite: 'open-platform-live-access-sql', passed: true, assertions: 13 }));
} finally {
  await db.close();
}
