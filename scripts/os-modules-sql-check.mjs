// Disposable local PGlite verification for supabase/migrations/20261204183258_os_modules_v1.sql and rollback.
// Uses pinned PGLITE_MODULE_PATH only; never touches live Supabase.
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
const { pgcrypto } = await import(pathToFileURL(path.join(path.dirname(modulePath), 'contrib/pgcrypto.js')));
const db = new PGlite({ extensions: { pgcrypto } });

const OWNER = '00000000-0000-4000-8000-000000000003';
const USER_A = '00000000-0000-4000-8000-0000000000a1';
const USER_B = '00000000-0000-4000-8000-0000000000b2';
let assertions = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); assertions++; };
const eq = (a, b, msg) => { assert.equal(a, b, msg); assertions++; };

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema if not exists auth;
    create table auth.users (id uuid primary key);
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
  `);
  await db.query('insert into auth.users(id) values ($1), ($2), ($3)', [OWNER, USER_A, USER_B]);

  const upSql = fs.readFileSync(path.join(root, 'supabase/migrations/20261204183258_os_modules_v1.sql'), 'utf8');
  const downSql = fs.readFileSync(path.join(root, 'supabase/pending/os_modules_v1.rollback.sql'), 'utf8');
  await db.exec(upSql);
  // Idempotent re-apply check.
  await db.exec(upSql);

  // 1. Guest sees only public modules unlocked (Marketplace, Play, HERE, Globe, Games), never admin_only.
  const guestRows = (await db.query('select * from public.os_resolve_user_modules(null, false)')).rows;
  ok(guestRows.length >= 25, 'catalog contains seeded non-admin modules');
  ok(!guestRows.some(r => r.access_mode === 'admin_only'), 'guest never sees admin_only modules');
  const guestUnlocked = new Set(guestRows.filter(r => r.unlocked).map(r => r.module_key));
  ok(guestUnlocked.has('marketplace') && guestUnlocked.has('world') && guestUnlocked.has('games'), 'guest gets public OS apps');
  ok(!guestUnlocked.has('inbox') && !guestUnlocked.has('crm') && !guestUnlocked.has('code-build'), 'guest cannot access paid/admin modules');

  // 2. Signed-in user sees free modules (`home`, `library`), not paid ones.
  const memberRows = (await db.query('select * from public.os_resolve_user_modules($1, false)', [USER_A])).rows;
  const byKey = rows => Object.fromEntries(rows.map(r => [r.module_key, r]));
  let mA = byKey(memberRows);
  eq(mA.home.unlocked, true, 'signed-in user gets free home module');
  eq(mA.inbox.unlocked, false, 'signed-in user starts locked out of paid inbox');
  eq(mA.inbox.pricing_model, 'both', 'inbox supports mixed pricing');
  eq(mA['music-catalog'].pricing_model, 'both', 'music-catalog supports mixed pricing');
  eq(mA['song-test'].pricing_model, 'one_time', 'song-test is one_time only');
  eq(mA.orders.pricing_model, 'subscription', 'orders is subscription only');

  // 3. Admin grant override unlocks even paid OR admin_only modules for USER_A, while USER_B stays locked.
  await db.query(`
    insert into public.os_user_modules(user_id, module_key, enabled, source, billing_mode, status, granted_by, note)
    values ($1, 'inbox', true, 'admin_override', 'override', 'active', $2, 'VIP gift'),
           ($1, 'home', false, 'admin_override', 'override', 'revoked', $2, 'Temporarily disabled'),
           ($1, 'eup', true, 'admin_override', 'override', 'active', $2, 'Trusted collaborator')
  `, [USER_A, OWNER]);
  mA = byKey((await db.query('select * from public.os_resolve_user_modules($1, false)', [USER_A])).rows);
  const mB = byKey((await db.query('select * from public.os_resolve_user_modules($1, false)', [USER_B])).rows);
  eq(mA.inbox.unlocked, true, 'admin_override enabled unlocks paid module');
  eq(mA.home.unlocked, false, 'admin_override disabled revokes even free module');
  eq(mA.eup.unlocked, true, 'admin_override enabled unlocks admin_only module for granted user');
  eq(mB.inbox.unlocked, false, 'grant to USER_A never leaks to USER_B');
  eq(mB.eup, undefined, 'USER_B still cannot see ungranted admin_only module');

  // 4. Paid Stripe purchases: one_time stays unlocked forever; active subscription unlocks; expired subscription locks.
  await db.query(`
    insert into public.os_user_modules(user_id, module_key, enabled, source, billing_mode, status, current_period_end)
    values ($1, 'song-test', true, 'stripe_one_time', 'one_time', 'active', null),
           ($1, 'orders', true, 'stripe_subscription', 'subscription', 'active', now() + interval '14 days'),
           ($1, 'crm', true, 'stripe_subscription', 'subscription', 'active', now() - interval '1 hour')
  `, [USER_B]);
  const checkB = byKey((await db.query('select * from public.os_resolve_user_modules($1, false)', [USER_B])).rows);
  eq(checkB['song-test'].unlocked, true, 'one_time Stripe unlock works');
  eq(checkB.orders.unlocked, true, 'active Stripe subscription unlocks');
  eq(checkB.crm.unlocked, false, 'expired Stripe subscription fails closed');

  // 5. House owner sees all 36 modules including admin_only + Switchboard unlocked regardless.
  const ownerRows = (await db.query('select * from public.os_resolve_user_modules($1, true)', [OWNER])).rows;
  ok(ownerRows.length === 36, `expected 36 seeded modules, got ${ownerRows.length}`);
  ok(ownerRows.every(r => r.unlocked === true), 'house owner has every module unlocked');

  // 6. Direct RLS security proof: authenticated USER_A cannot spoof admin_override, mutate os_modules, call privileged RPC, or read USER_B rows.
  await db.exec('begin; set local role authenticated;');
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [USER_A]);
  const selfRows = (await db.query('select user_id, module_key from public.os_user_modules')).rows;
  ok(selfRows.every(r => r.user_id === USER_A), 'RLS restricts authenticated reads to own rows only');
  const visibleAdmin = (await db.query("select module_key from public.os_modules where access_mode = 'admin_only'")).rows;
  eq(visibleAdmin.length, 0, 'RLS hides admin_only modules from direct authenticated table read');
  await db.exec('rollback;');

  for (const [label, q, params] of [
    ['authenticated insert os_user_modules refused', "insert into public.os_user_modules(user_id, module_key, enabled, source) values ($1, 'crm', true, 'admin_override')", [USER_A]],
    ['authenticated update os_modules refused', "update public.os_modules set access_mode = 'public' where module_key = 'crm'", []],
    ['authenticated rpc os_resolve_user_modules refused', 'select * from public.os_resolve_user_modules($1, true)', [USER_A]],
    ['authenticated rpc os_user_has_module refused', "select public.os_user_has_module($1, 'crm', true)", [USER_A]]
  ]) {
    await db.exec('begin; set local role authenticated;');
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [USER_A]);
    await assert.rejects(() => db.query(q, params), /permission denied/i, label);
    assertions++;
    await db.exec('rollback;');
  }

  // 7. Clean rollback removes all OS objects.
  await db.exec(downSql);
  const leftover = (await db.query("select to_regclass('public.os_modules') as m, to_regclass('public.os_user_modules') as u, to_regclass('public.os_module_events') as e")).rows[0];
  eq(leftover.m, null, 'rollback drops os_modules');
  eq(leftover.u, null, 'rollback drops os_user_modules');
  eq(leftover.e, null, 'rollback drops os_module_events');

  console.log(JSON.stringify({ suite: 'os-modules-sql', engine: 'disposable PGlite/PostgreSQL', assertions, passed: true, production_changes: false }));
} finally {
  await db.close();
}
