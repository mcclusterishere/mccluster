import test from 'node:test';
import assert from 'node:assert/strict';
import { handleHq } from '../src/hq/stations.js';
import { LABS, stateFrom, autoScore, funnelEventId, funnelSummary, checkoutBlock, cleanSource, FUNNEL_STAGES, ownsPath } from '../src/hq/funnel.js';

const lab = LABS.get('diagnose-bench-07');
const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_ROLE_KEY: 'service' };
const ev = (action_id, payload, at = '2026-11-29T00:00:00Z') => ({ action_id, payload, occurred_at: at });

test('the bundled lab is coherent: one right answer each, rubric criteria match the scorer', () => {
  assert.equal(lab.diagnoses.filter((d) => d.correct).length, 1);
  assert.equal(lab.fixes.filter((f) => f.correct).length, 1);
  assert.ok(lab.checks.filter((c) => c.relevant).length >= 3);
  const auto = autoScore(lab, stateFrom(lab, []));
  assert.deepEqual(Object.keys(auto.scores).sort(), lab.rubric.criteria.map((c) => c.criterion_id).sort());
  assert.ok(lab.rubric.completion_threshold <= auto.max_total);
});

test('public lab content never carries the answers, results or feedback', async () => {
  globalThis.fetch = async () => { throw new Error('no database call is expected for a guest'); };
  const r = await handleHq(new Request('https://api.mccluster.org/v1/hq/lab/diagnose-bench-07'), env, { authUser: async () => null, requireHouseOwner: async () => { throw Object.assign(new Error('no'), { status: 403 }); } });
  assert.equal(r.status, 200);
  const body = await r.json();
  const text = JSON.stringify(body.lab);
  for (const leak of ['"correct"', '"result"', '"feedback"', '"relevant"', 'thermal trip', 'packed with grey dust', '99 °C']) assert.ok(!text.includes(leak), `no ${leak}`);
  assert.equal(body.me, null);
});

test('state and score come only from recorded selections', () => {
  const state = stateFrom(lab, [
    ev('hq.lab.checkin', {}), ev('hq.lab.check', { check_id: 'hw-monitor' }), ev('hq.lab.check', { check_id: 'hw-monitor' }),
    ev('hq.lab.check', { check_id: 'memory-test' }), ev('hq.lab.diagnose', { diagnosis_id: 'memory-fault' }),
    ev('hq.lab.diagnose', { diagnosis_id: 'cpu-overheating-dust' }), ev('hq.lab.fix', { fix_id: 'clean-cooler-repaste' }),
    ev('hq.lab.check', { check_id: 'not-a-check' }),
  ]);
  assert.equal(state.checks.length, 2, 'a repeated or unknown check is not counted');
  assert.deepEqual([state.diagnosed_on_attempt, state.fixed_on_attempt, state.step], [2, 1, 'F5']);
  assert.deepEqual(autoScore(lab, state).scores, { evidence: 1, diagnosis: 2, fix: 3, efficiency: 2 });
});

test('funnel ids are deterministic UUIDs per fact, and sources are normalized', async () => {
  const a = await funnelEventId('hq_lab_start', 'session-1');
  assert.equal(a, await funnelEventId('hq_lab_start', 'session-1'));
  assert.notEqual(a, await funnelEventId('hq_lab_complete', 'session-1'));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(cleanSource('Newsletter'), 'newsletter');
  assert.equal(cleanSource('<script>'), 'direct');
  assert.equal(cleanSource(''), 'direct');
});

test('funnel summary counts by source with conversion, ignoring unknown names', () => {
  const rows = [
    ...Array(4).fill({ name: 'hq_tour_view', props: { source: 'news' } }),
    { name: 'hq_lab_start', props: { source: 'news' } }, { name: 'hq_lab_complete', props: { source: 'news' } },
    { name: 'hq_pilot_inquiry', props: { source: 'x y' } }, { name: 'album_play', props: { source: 'news' } },
  ];
  const f = funnelSummary(rows);
  assert.deepEqual(f.stages, FUNNEL_STAGES);
  const news = f.sources.find((s) => s.source === 'news');
  assert.deepEqual([news.counts.hq_tour_view, news.conversion.tour_to_lab_start, news.conversion.lab_start_to_complete], [4, 25, 100]);
  assert.equal(f.sources.find((s) => s.source === 'direct').counts.hq_pilot_inquiry, 1, 'a malformed source counts as direct');
});

test('checkout names exactly what blocks it, and a live key never charges unless the owner allows live charges', () => {
  const row = { status: 'accepted', payment_status: 'none' };
  const s = { price_per_seat_cents: 15000, checkout_enabled: true, live_charges_enabled: false };
  assert.equal(checkoutBlock({ ...row, status: 'quoted' }, s, { STRIPE_SECRET_KEY: 'sk_test_x' }), 'quote_not_accepted');
  assert.equal(checkoutBlock(row, { ...s, price_per_seat_cents: null }, { STRIPE_SECRET_KEY: 'sk_test_x' }), 'no_price_configured');
  assert.equal(checkoutBlock(row, { ...s, checkout_enabled: false }, { STRIPE_SECRET_KEY: 'sk_test_x' }), 'checkout_disabled_by_owner');
  assert.equal(checkoutBlock(row, s, {}), 'stripe_not_configured');
  assert.equal(checkoutBlock(row, s, { STRIPE_SECRET_KEY: 'pk_test_x' }), 'stripe_key_unrecognized');
  assert.equal(checkoutBlock(row, s, { STRIPE_SECRET_KEY: 'sk_live_x' }), 'live_charges_off');
  assert.equal(checkoutBlock(row, s, { STRIPE_SECRET_KEY: 'sk_test_x' }), null);
  assert.equal(checkoutBlock({ ...row, payment_status: 'paid' }, s, { STRIPE_SECRET_KEY: 'sk_test_x' }), 'already_paid');
});

test('learner, facilitator and owner routes refuse before any database read when signed out', async () => {
  globalThis.fetch = async () => { throw new Error('no database call is expected here'); };
  const o = { authUser: async () => null, requireHouseOwner: async () => { throw Object.assign(new Error('Authentication required'), { status: 401 }); } };
  const post = (p) => handleHq(new Request(`https://api.mccluster.org${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), env, o);
  for (const p of ['/v1/hq/lab/diagnose-bench-07/checkin', '/v1/hq/lab/diagnose-bench-07/check', '/v1/hq/lab/diagnose-bench-07/report/share', '/v1/hq/admin/pilot/settings']) {
    assert.equal((await post(p)).status, 401, p);
  }
  assert.equal((await handleHq(new Request('https://api.mccluster.org/v1/hq/lab/not-a-lab'), env, o)).status, 404);
  assert.equal((await handleHq(new Request('https://api.mccluster.org/v1/hq/lab/shared/short'), env, o)).status, 404);
  assert.ok(ownsPath(['admin', 'pilots']) && !ownsPath(['admin', 'state']) && !ownsPath(['stations']));
});

test('a tour view under Global Privacy Control is not counted', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('[]'); };
  const r = await handleHq(new Request('https://api.mccluster.org/v1/hq/funnel/tour', { method: 'POST', headers: { 'content-type': 'application/json', 'sec-gpc': '1' }, body: JSON.stringify({ visit: 'c0ffee00-0000-4000-8000-00000000abcd' }) }), env, { authUser: async () => null, requireHouseOwner: async () => ({}) });
  assert.equal((await r.json()).counted, false);
  assert.equal(called, false);
});
