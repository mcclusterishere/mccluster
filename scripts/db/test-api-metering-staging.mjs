#!/usr/bin/env node
/* Staged proof of developer-API credit metering, with a capped test consumer and zero billing.
 *
 * Builds a disposable PostgreSQL database from the real platform-API migrations in supabase/migrations (a small stub
 * supplies the tables they reference), then drives the same RPCs Worker `mccluster` calls
 * (workers/mccluster/src/platform-api-metered.js: api_reserve_usage, then api_settle_usage) through successes,
 * retries with the same idempotency key, failures and a cap. It measures credits, ledger writes and storage per
 * capability and reports who used what and what would have been debited.
 *
 * Zero billing: no Stripe, no subscription, no prices; the test consumers sit on the free `developer` plan with a
 * capped monthly allowance and a staged grant. Never point PGHOST at Supabase.
 *
 *   PGHOST=... PGPORT=... PGUSER=... node scripts/db/test-api-metering-staging.mjs [--report out.json] */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

if (/supabase/i.test(process.env.PGHOST || '')) { console.error('refusing to run against Supabase'); process.exit(2); }
const root = new URL('../../', import.meta.url);
const db = `api_metering_${process.pid}`;
const MIGRATIONS = [
  '20260913023845_mnet_platform_api_commercial_layer', '20260913024042_platform_api_credit_exhaustion_guard',
  '20260913024201_mnet_notifications_and_api_catalog_expansion', '20260913024228_platform_api_plan_and_billing_scaffold',
  '20260913035004_platform_api_scope_entitlements', '20260913040002_platform_api_atomic_usage_metering',
  '20260913040800_platform_api_monthly_allowance_overage_spend_guard', '20260913043637_platform_api_rate_limit_enforcement',
];
const STUB = `
do $r$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $r$;
create table public.m_people (id uuid primary key default gen_random_uuid(), status text default 'active', created_at timestamptz default now(), updated_at timestamptz default now());
create table public.orgs (id uuid primary key default gen_random_uuid(), slug text unique, name text);
create table public.platform_apps (id uuid primary key default gen_random_uuid(), app_key text unique);
create table public.compute_credit_reservations (id uuid primary key default gen_random_uuid(), consumer_id uuid, status text, reserved_credits bigint, settled_credits bigint, created_at timestamptz default now());
create function public.current_m_uid() returns uuid language sql stable as 'select null::uuid';
create table public.network_follows (follower_m_uid uuid, followed_m_uid uuid, status text);
create table public.network_posts (id uuid primary key default gen_random_uuid(), author_m_uid uuid, reply_to_id uuid);
create table public.network_reactions (post_id uuid, actor_m_uid uuid, reaction text);`;

function psql(sql, database = db) {
  const r = spawnSync('psql', ['-qAt', '-v', 'ON_ERROR_STOP=1', '-d', database], { input: sql, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: ((r.stderr || '').split('\n').find((l) => l.includes('ERROR')) || r.stderr || '').trim() };
}
const must = (sql) => { const r = psql(sql); if (!r.ok) throw new Error(r.err); return r.out; };
const one = (sql) => JSON.parse(must(`select coalesce((${sql})::text,'null')`) || 'null');
let failures = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures += 1; };

const reportArg = process.argv.indexOf('--report');
const report = { schema: 'mccluster-api-metering-staging/1', mode: 'staged_zero_billing', database: 'disposable PostgreSQL', phases: {} };

if (!psql(`create database ${db}`, 'postgres').ok) { console.error('cannot create database'); process.exit(1); }
try {
  must(STUB);
  for (const m of MIGRATIONS) must(readFileSync(new URL(`supabase/migrations/${m}.sql`, root), 'utf8'));
  report.migrations = MIGRATIONS;

  // --- two staged consumers on the free developer plan, capped, zero billing
  const people = { a: randomUUID(), b: randomUUID() };
  must(`insert into public.m_people(id) values ('${people.a}'),('${people.b}');`);
  const consumer = (slug, owner, cap) => must(`insert into public.api_consumers(owner_m_uid, name, slug, plan_code, monthly_credit_limit, hard_spend_limit_cents, settings)
    values ('${owner}', '${slug}', '${slug}', 'developer', ${cap}, 0, '{"staged":true,"billing":false,"allow_overage":false}') returning id`);
  const A = consumer('staging-capped-a', people.a, 200);
  const B = consumer('staging-capped-b', people.b, 60);
  const key = (c, name) => must(`insert into public.api_keys(consumer_id, key_prefix, secret_hash, name, scopes) values ('${c}', 'mcc_live_stage', md5(random()::text), '${name}', array['mnet:read']) returning id`);
  const keys = { A: key(A, 'a-key'), B: key(B, 'b-key') };
  const grant = (c, n) => must(`insert into public.api_credit_ledger(consumer_id, delta, reason, metadata) values ('${c}', ${n}, 'staging_test_grant', '{"staged":true,"billing":false}')`);
  grant(A, 200); grant(B, 60);

  const products = Object.fromEntries(must(`select string_agg(product_key||'='||default_unit_cost, ',') from public.api_products`).split(',').map((s) => s.split('=')).map(([k, v]) => [k, Number(v)]));
  report.unit_costs_credits = products;

  const call = (c, k, product, requestId, outcome) => {
    const t0 = process.hrtime.bigint();
    const r = psql(`select reservation_id, reserved_units, balance_after_reservation from public.api_reserve_usage('${requestId}', '${c}', '${k}', '${product}', '/v1/${product.replace('.', '/')}', 'GET', null, '{}')`);
    if (!r.ok) return { reserved: false, refused: r.err.replace(/^.*ERROR:\s*/, ''), ms: Number(process.hrtime.bigint() - t0) / 1e6 };
    const s = psql(outcome === 'fail'
      ? `select * from public.api_settle_usage('${requestId}', 502, null, 40, null, '{"reason":"request_failed"}', true)`
      : `select * from public.api_settle_usage('${requestId}', 200, null, 40, null, '{}', false)`);
    return { reserved: true, settled: s.ok, settle_error: s.ok ? null : s.err.replace(/^.*ERROR:\s*/, ''), ms: Number(process.hrtime.bigint() - t0) / 1e6 };
  };

  // workload: per consumer and capability, successes, retries of the same request, failures, then calls until the cap
  function runWorkload(label) {
    const log = [];
    const plan = [
      { who: 'A', product: 'mnet.read', ok: 10, retries: 3, fail: 2 },
      { who: 'A', product: 'platform.identity', ok: 5, retries: 1, fail: 1 },
      { who: 'A', product: 'ai.harness', ok: 4, retries: 1, fail: 1 },
      { who: 'A', product: 'media.generate', ok: 20, retries: 0, fail: 1 }, // drives A into its cap
      { who: 'B', product: 'mnet.read', ok: 5, retries: 1, fail: 1 },
      { who: 'B', product: 'media.generate', ok: 5, retries: 0, fail: 0 }, // drives B into its cap
    ];
    for (const step of plan) {
      const c = step.who === 'A' ? A : B; const k = keys[step.who];
      for (let i = 0; i < step.ok; i += 1) {
        const id = `${label}-${step.who}-${step.product}-ok-${i}`;
        log.push({ ...step, kind: 'ok', ...call(c, k, step.product, id, 'ok') });
        if (i < step.retries) log.push({ ...step, kind: 'retry', ...call(c, k, step.product, id, 'ok') }); // same idempotency key
      }
      for (let i = 0; i < step.fail; i += 1) log.push({ ...step, kind: 'fail', ...call(c, k, step.product, `${label}-${step.who}-${step.product}-fail-${i}`, 'fail') });
    }
    return log;
  }

  function summarize(log, label) {
    const rows = {};
    for (const e of log) {
      const key = `${e.who === 'A' ? 'staging-capped-a' : 'staging-capped-b'}|${e.product}`;
      const r = rows[key] ||= { consumer: key.split('|')[0], capability: e.product, unit_cost: products[e.product], attempts: 0, ok: 0, retries: 0, failed: 0, refused: 0, stuck_settlements: 0, db_ms: 0 };
      r.attempts += 1; r.db_ms += e.ms;
      if (!e.reserved) r.refused += 1;
      else if (e.kind === 'retry') r.retries += 1;
      else if (e.kind === 'fail') { r.failed += 1; if (!e.settled) r.stuck_settlements += 1; }
      else r.ok += 1;
    }
    for (const r of Object.values(rows)) {
      const c = r.consumer === 'staging-capped-a' ? A : B;
      const ledger = one(`select json_build_object('debited', coalesce(-sum(delta) filter (where delta < 0),0), 'refunded', coalesce(sum(delta) filter (where reason = 'api_usage_reservation_release'),0), 'rows', count(*))
        from public.api_credit_ledger where consumer_id = '${c}' and metadata->>'product_key' = '${r.capability}'`);
      const usage = one(`select json_build_object('events', count(*), 'units', coalesce(sum(units),0)) from public.api_usage_events where consumer_id = '${c}' and product_key = '${r.capability}'`);
      const res = one(`select json_build_object('reserved', count(*) filter (where status='reserved'), 'settled', count(*) filter (where status='settled'), 'released', count(*) filter (where status='released'), 'rows', count(*)) from public.api_usage_reservations where consumer_id = '${c}' and product_key = '${r.capability}'`);
      const bytes = one(`select json_build_object(
          'ledger', coalesce((select sum(pg_column_size(l.*)) from public.api_credit_ledger l where consumer_id='${c}' and metadata->>'product_key'='${r.capability}'),0),
          'reservations', coalesce((select sum(pg_column_size(x.*)) from public.api_usage_reservations x where consumer_id='${c}' and product_key='${r.capability}'),0),
          'usage_events', coalesce((select sum(pg_column_size(u.*)) from public.api_usage_events u where consumer_id='${c}' and product_key='${r.capability}'),0))`);
      r.credits_debited_net = ledger.debited - ledger.refunded;
      r.credits_refunded = ledger.refunded;
      r.credits_for_delivered_work = usage.units;
      r.credits_wrongly_held = r.credits_debited_net - usage.units; // debited but never delivered
      r.ledger_rows = ledger.rows; r.usage_events = usage.events; r.reservations = res;
      r.storage_bytes = bytes; r.storage_bytes_total = bytes.ledger + bytes.reservations + bytes.usage_events;
      r.storage_bytes_per_attempt = r.attempts ? Math.round(r.storage_bytes_total / r.attempts) : 0;
      r.effective_credits_per_successful_call = r.ok ? +(r.credits_debited_net / r.ok).toFixed(2) : null;
      r.db_ms = +r.db_ms.toFixed(1);
    }
    const balances = { 'staging-capped-a': Number(must(`select public.api_credit_balance('${A}')`)), 'staging-capped-b': Number(must(`select public.api_credit_balance('${B}')`)) };
    const keyStatus = must(`select string_agg(name||'='||status, ',' order by name) from public.api_keys`);
    report.phases[label] = { by_consumer_and_capability: Object.values(rows), balances, key_status: keyStatus };
    return { rows: Object.values(rows), balances };
  }

  // ---- phase 1: current production SQL
  const before = summarize(runWorkload('current'), 'current_migrations');
  const stuck = before.rows.reduce((n, r) => n + r.stuck_settlements, 0);
  const held = before.rows.reduce((n, r) => n + r.credits_wrongly_held, 0);
  check('retries with the same idempotency key never charge twice', before.rows.every((r) => r.usage_events === r.ok + r.stuck_settlements * 0));
  check('the cap refuses work once the staged allowance is spent', before.rows.filter((r) => r.capability === 'media.generate').every((r) => r.refused > 0),
    before.rows.filter((r) => r.capability === 'media.generate').map((r) => `${r.consumer}: ${r.refused} refused`).join(', '));
  check('no consumer goes below zero', Object.values(before.balances).every((b) => b >= 0), JSON.stringify(before.balances));
  check('BUG REPRODUCED on current migrations: a failed request cannot be released, its credits stay debited', stuck > 0 && held > 0,
    `${stuck} failed requests stuck, ${held} credits held for work never delivered`);
  report.bug = { stuck_settlements: stuck, credits_wrongly_held: held, cause: 'api_usage_events CHECK (units > 0) rejects the zero-unit release row; the settlement rolls back' };

  // ---- phase 2: same workload on a fresh database with the pending fix
  must(`truncate public.api_usage_events, public.api_usage_reservations, public.api_credit_ledger cascade; update public.api_keys set status='active'`);
  grant(A, 200); grant(B, 60);
  must(readFileSync(new URL('supabase/pending/20261129030000_api_usage_release_settlement_v1.sql', root), 'utf8'));
  const after = summarize(runWorkload('fixed'), 'with_pending_fix_20261129030000');
  check('with the pending fix every failed request is released and refunded', after.rows.every((r) => r.stuck_settlements === 0 && r.credits_wrongly_held === 0));
  check('with the fix, net debit equals delivered work for every consumer and capability', after.rows.every((r) => r.credits_debited_net === r.credits_for_delivered_work));
  check('a success still cannot be recorded at zero units', !psql(`insert into public.api_usage_events(consumer_id, product_key, endpoint, method, units, status_code) values ('${A}', 'mnet.read', '/x', 'GET', 0, 200)`).ok);

  // ---- zero billing
  check('no subscription, Stripe customer or price was created', Number(must(`select count(*) from public.api_subscriptions`)) === 0
    && must(`select coalesce(string_agg(plan_code,','),'') from public.api_plans where plan_code='developer' and (monthly_price_cents <> 0 or stripe_price_id is not null)`) === '');
  check('overage stays off: a consumer over its allowance is refused, not billed', after.rows.some((r) => r.refused > 0));
  report.billing = { subscriptions: 0, stripe_calls: 0, dollars: 0, prices_set: false, note: 'credits only; no price is defined for any plan beyond the free developer plan, and none was set here' };
  report.not_measured = ['provider cost passthrough (no provider was called)', 'Worker CPU time', 'Supabase egress'];
} catch (error) {
  console.error(error);
  failures += 1;
} finally {
  psql(`drop database if exists ${db}`, 'postgres');
}
if (reportArg > -1) writeFileSync(process.argv[reportArg + 1], JSON.stringify(report, null, 2));
const fixed = report.phases.with_pending_fix_20261129030000;
if (fixed) {
  console.log('\nWho used what, with the pending fix (credits):');
  console.log('consumer            capability         unit ok retry fail refused debited refunded  bytes/attempt');
  for (const r of fixed.by_consumer_and_capability) console.log(`${r.consumer.padEnd(19)} ${r.capability.padEnd(18)} ${String(r.unit_cost).padStart(4)} ${String(r.ok).padStart(2)} ${String(r.retries).padStart(5)} ${String(r.failed).padStart(4)} ${String(r.refused).padStart(7)} ${String(r.credits_debited_net).padStart(7)} ${String(r.credits_refunded).padStart(8)} ${String(r.storage_bytes_per_attempt).padStart(14)}`);
  console.log('balances:', JSON.stringify(fixed.balances));
}
console.log(failures ? `FAIL ${failures} check(s)` : 'PASS api metering staging proof (disposable PostgreSQL, zero billing)');
process.exit(failures ? 1 : 0);
