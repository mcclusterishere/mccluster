import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// Proof for supabase/pending/app_experience_settings_v1.sql on a disposable PGlite database. It never connects to
// canonical Supabase and never applies anything there.
//   PGLITE_MODULE_PATH=<pinned PGlite>/dist/index.js node scripts/app-experience-sql-check.mjs
// Base: stub roles and minimal public.orgs / public.org_members, then this file (twice). Checks: the guard, the
// native seed, privileges (no table grants; functions for service_role only), owner-only change (member, another
// org's owner, a stranger and a null actor refused), section/mode validation, history on every accepted change,
// rollback refusal with history, then forced rollback and re-apply.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(`${root}/${file}`, 'utf8');
const PENDING = 'supabase/pending/app_experience_settings_v1.sql';
const ROLLBACK = 'supabase/pending/app_experience_settings_v1.rollback.sql';

const modulePath = process.env.PGLITE_MODULE_PATH;
if (!modulePath || !path.isAbsolute(modulePath)) throw Error('Set PGLITE_MODULE_PATH to pinned PGlite');
const { PGlite } = await import(pathToFileURL(modulePath));
const db = new PGlite();

const HOUSE = 'a0000000-0000-4000-8000-000000000001';
const OTHER_ORG = 'a0000000-0000-4000-8000-000000000002';
const OWNER = 'd0000000-0000-4000-8000-000000000001';
const MEMBER = 'd0000000-0000-4000-8000-000000000002';
const OTHER_OWNER = 'd0000000-0000-4000-8000-000000000003';
const STRANGER = 'd0000000-0000-4000-8000-000000000004';

let checks = 0;
async function check(name, fn) {
  try { await fn(); checks += 1; } catch (error) { error.message = `[${name}] ${error.message}`; throw error; }
}
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
async function refused(promise, pattern) {
  await assert.rejects(promise, (error) => { assert.match(String(error.message), pattern); return true; });
}
/* a refused file leaves its own transaction aborted; a migration runner rolls it back, and so does this proof */
async function refusedFile(sql, pattern) {
  await refused(db.exec(sql), pattern);
  await db.exec('rollback');
}
const set = (actor, section, mode) => one('select public.app_experience_set($1, $2, $3) as r', [actor, section, mode]);
const state = async () => (await one('select public.app_experience_get() as r')).r;

await check('guard refuses without orgs', () => refusedFile(read(PENDING), /needs public\.orgs and public\.org_members/));
await check('guard left nothing behind', async () => assert.equal((await one("select to_regclass('public.app_experience_settings') as t")).t, null));

await db.exec(`
  do $$ begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$;
  create table public.orgs (id uuid primary key, slug text unique not null);
  create table public.org_members (org_id uuid not null, profile_id uuid not null, role text not null, primary key (org_id, profile_id));
  insert into public.orgs values ('${HOUSE}', 'mccluster'), ('${OTHER_ORG}', 'someone-else');
  insert into public.org_members values ('${HOUSE}', '${OWNER}', 'owner'), ('${HOUSE}', '${MEMBER}', 'member'), ('${OTHER_ORG}', '${OTHER_OWNER}', 'owner');
`);
await db.exec(read(PENDING));
await db.exec(read(PENDING)); // applying twice is safe

await check('seeded native everywhere', async () => {
  assert.deepEqual((await state()).sections, { play: 'native', home: 'native', world: 'native', uprise: 'native' });
});

await check('no table privileges for any client role, RLS on', async () => {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const table of ['app_experience_settings', 'app_experience_changes']) {
      const r = await one(`select has_table_privilege('${role}', 'public.${table}', 'select') as s, has_table_privilege('${role}', 'public.${table}', 'insert') as i, has_table_privilege('${role}', 'public.${table}', 'update') as u`);
      assert.deepEqual(r, { s: false, i: false, u: false }, `${role} on ${table}`);
    }
  }
  const rls = await db.query("select relname, relrowsecurity from pg_class where relname in ('app_experience_settings','app_experience_changes')");
  assert.ok(rls.rows.length === 2 && rls.rows.every((r) => r.relrowsecurity));
});

await check('functions execute for service_role only', async () => {
  for (const [fn, roles] of [['public.app_experience_get()', ['anon', 'authenticated']], ['public.app_experience_set(uuid,text,text)', ['anon', 'authenticated']]]) {
    for (const role of roles) assert.equal((await one(`select has_function_privilege('${role}', '${fn}', 'execute') as e`)).e, false, `${role} ${fn}`);
    assert.equal((await one(`select has_function_privilege('service_role', '${fn}', 'execute') as e`)).e, true, fn);
  }
});

await check('only the house owner may change a section', async () => {
  for (const actor of [MEMBER, OTHER_OWNER, STRANGER, null]) await refused(set(actor, 'play', 'web'), /APP_EXPERIENCE_OWNER_REQUIRED/);
  assert.equal((await state()).sections.play, 'native');
  assert.equal(Number((await one('select count(*) as n from public.app_experience_changes')).n), 0);
});

await check('section and mode come from fixed lists', async () => {
  for (const section of ['control', 'owner', '', null]) await refused(set(OWNER, section, 'web'), /APP_EXPERIENCE_SECTION/);
  for (const mode of ['hybrid', '', null]) await refused(set(OWNER, 'play', mode), /APP_EXPERIENCE_MODE/);
  assert.equal(Number((await one('select count(*) as n from public.app_experience_changes')).n), 0);
});

await check('an owner change is saved, returned and recorded', async () => {
  const r = (await set(OWNER, 'world', 'web')).r;
  assert.equal(r.sections.world, 'web');
  assert.equal(r.sections.play, 'native');
  const row = await one("select mode, updated_by from public.app_experience_settings where section = 'world'");
  assert.deepEqual(row, { mode: 'web', updated_by: OWNER });
  const h = await one('select section, from_mode, to_mode, changed_by from public.app_experience_changes order by id desc limit 1');
  assert.deepEqual(h, { section: 'world', from_mode: 'native', to_mode: 'web', changed_by: OWNER });
});

await check('switching back is recorded too', async () => {
  await set(OWNER, 'world', 'native');
  assert.equal((await state()).sections.world, 'native');
  assert.equal(Number((await one('select count(*) as n from public.app_experience_changes')).n), 2);
});

await check('re-applying keeps the owner\'s choices and history', async () => {
  await set(OWNER, 'play', 'web');
  await db.exec(read(PENDING));
  assert.equal((await state()).sections.play, 'web');
  assert.equal(Number((await one('select count(*) as n from public.app_experience_changes')).n), 3);
});

await check('rollback refuses while history exists', () => refusedFile(read(ROLLBACK), /holds history/));
await check('refused rollback left everything', async () => assert.equal((await state()).sections.play, 'web'));

await check('forced rollback removes everything, and re-apply starts native', async () => {
  await db.exec(`set mccluster.app_experience_rollback_force = 'on'; ${read(ROLLBACK)}`);
  for (const t of ['app_experience_settings', 'app_experience_changes']) assert.equal((await one(`select to_regclass('public.${t}') as t`)).t, null);
  assert.equal((await one("select to_regprocedure('public.app_experience_get()') as f")).f, null);
  await db.exec(read(PENDING));
  assert.deepEqual((await state()).sections, { play: 'native', home: 'native', world: 'native', uprise: 'native' });
});

console.log(JSON.stringify({ proof: 'app_experience_settings_v1', checks, database: 'disposable PGlite' }));
