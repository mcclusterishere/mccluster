// Equity Uprise HQ funnel, proven end to end on a phone viewport against the local staging stack
// (scripts/staging/hq-funnel/serve.mjs: the pending migrations on a throwaway PostgreSQL, the repository's PostgREST
// subset, the real Worker handler, the real pages, an Auth double and a local Stripe TEST stand-in).
//
// Journeys: teaser → free lab → printable report → share and revoke; partner request → owner quote → accept →
// test-mode payment → scheduling; assigned learner → facilitator review, grade and completion record.
// Checks: signed-out and other-account access to a private report, revoked seats, cross-org facilitator isolation,
// owner-only operations, funnel event deduplication and privacy, payment state, 390 px layout.
//
// Usage (see serve.mjs for the prerequisites):
//   PGHOST=127.0.0.1 PGPORT=5497 PGUSER=postgres HQ_STAGING_PG=/tmp/hqpg HQ_E2E_OUT=/path/to/out \
//   node scripts/e2e/hq-funnel.e2e.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { startStaging } from '../staging/hq-funnel/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.HQ_E2E_OUT || join(ROOT, '.hq-funnel-e2e');
mkdirSync(OUT, { recursive: true });
const LAB = 'diagnose-bench-07';
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push({ name, ok: true }); console.log('ok   ', name); }
  catch (e) { results.push({ name, ok: false, error: e.message }); console.log('FAIL ', name, '\n     ', e.message); throw e; }
};

const s = await startStaging({ log: () => {} });
const { call, SITE, U, TOKENS, psql } = s;
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
const pageErrors = [];
async function phone(who) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (who) {
    await context.addInitScript(([t, id]) => { try { localStorage.setItem('mccdb_session', JSON.stringify({ access_token: t, refresh_token: 'staging-no-refresh', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 80000, user: { id } })); } catch (e) {} }, [TOKENS[who], U[who]]);
  }
  await context.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  /* nothing leaves the machine: only the local staging hosts answer */
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${who || 'guest'}: ${e.message}`));
  return { context, page };
}
const shot = (page, name) => page.screenshot({ path: join(OUT, name), fullPage: false });
async function noSideScroll(page, label) {
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  assert.equal(m.s, m.c, `${label}: scrollWidth ${m.s} != clientWidth ${m.c}`);
}
const events = (name) => Number(psql(`select count(*) from public.events where name = '${name}'`));
const eventsBy = (name, src) => Number(psql(`select count(*) from public.events where name = '${name}' and props->>'source' = '${src}'`));
const labUrl = (extra = '') => `${SITE}/hq/station.html?lab=${LAB}${extra}`;

let learnerASession, shareSecret, requestId, quoteSecret, pilotA, pilotB, learnerCSession;
try {
  /* ================= 1. teaser → free lab → report, on a phone ================= */
  await check('teaser: the tour, both calls to action and the approved renders at 390 px', async () => {
    const { page, context } = await phone(null);
    await page.goto(`${SITE}/hq/?src=newsletter`);
    await page.waitForSelector('[data-tour] [data-lab-cta]');
    const imgs = await page.$$eval('[data-tour] img', (xs) => xs.map((x) => x.getAttribute('src')));
    assert.deepEqual(imgs, ['./interiors/F01_ENTRY.webp', './interiors/F06_HALO_CLOSE.webp']);
    assert.equal(await page.textContent('[data-lab-cta]'), 'Can you diagnose this machine?');
    assert.equal(await page.textContent('[data-pilot-cta]'), 'Book a cohort pilot');
    assert.match(await page.getAttribute('[data-lab-cta]', 'href'), /station\.html\?lab=diagnose-bench-07&src=newsletter$/);
    assert.equal(await page.$$eval('a[href*="screens/building.html"]', (xs) => xs.length), 0, 'the tour does not open the owner-only 3D viewer');
    await page.waitForFunction(() => document.querySelector('[data-pilot-body] form'));
    await noSideScroll(page, '/hq/ tour');
    await shot(page, '01-tour-390.png');
    await page.reload(); await page.waitForSelector('[data-lab-cta]');
    await page.waitForTimeout(300);
    assert.equal(eventsBy('hq_tour_view', 'newsletter'), 1, 'one tour view per browser visit, reload included');
    await page.click('[data-lab-cta]');
    await page.waitForSelector('[data-state="signed_out"]');
    assert.match(await page.textContent('[data-machine]'), /Bench workstation BW-07/);
    await noSideScroll(page, 'lab F1 signed out');
    await shot(page, '02-lab-f1-signed-out.png');
    await context.close();
  });

  await check('free lab: check in, evidence, wrong answer with feedback, resume after reload, report on Floor 6', async () => {
    const { page, context } = await phone('learner_a');
    await page.goto(labUrl('&src=newsletter'));
    await page.waitForSelector('[data-checkin]');
    await page.click('[data-checkin]');
    await page.waitForSelector('[data-lab-status].err');
    assert.match(await page.textContent('[data-lab-status]'), /fictional/i, 'check-in needs the fictional-data acknowledgement');
    await page.check('[data-ack]');
    await page.click('[data-checkin]');
    await page.waitForSelector('[data-checks]');
    await page.click('[data-run-check="hw-monitor"]');
    await page.waitForSelector('[data-check="hw-monitor"][data-ran="1"]');
    await page.click('[data-run-check="memory-test"]');
    await page.waitForSelector('[data-check="memory-test"][data-ran="1"]');
    await page.check('input[name="dx"][value="memory-fault"]');
    await page.click('[data-diagnose]');
    await page.waitForSelector('[data-dx-history] li[data-correct="0"]');
    assert.match(await page.textContent('[data-dx-status]'), /Not yet/);
    await shot(page, '03-lab-f5-feedback.png');
    await page.reload();
    await page.waitForSelector('[data-checks]');
    assert.equal(await page.$$eval('[data-check][data-ran="1"]', (xs) => xs.length), 2, 'resume keeps the checks');
    assert.equal(await page.$$eval('[data-dx-history] li', (xs) => xs.length), 1, 'resume keeps the wrong attempt');
    await page.click('[data-run-check="event-log"]');
    await page.waitForSelector('[data-check="event-log"][data-ran="1"]');
    await page.check('input[name="dx"][value="cpu-overheating-dust"]');
    await page.click('[data-diagnose]');
    await page.waitForSelector('[data-dx-done]');
    await page.check('input[name="fx"][value="disable-thermal"]');
    await page.click('[data-fix]');
    await page.waitForSelector('[data-fix-history] li[data-correct="0"]');
    assert.match(await page.textContent('[data-fix-status]'), /Unsafe/);
    await page.check('input[name="fx"][value="clean-cooler-repaste"]');
    await page.click('[data-fix]');
    await page.waitForSelector('[data-finish]');
    await noSideScroll(page, 'lab F5');
    await page.click('[data-finish]');
    await page.waitForSelector('[data-report][data-redacted="0"]');
    const report = await page.textContent('[data-report]');
    for (const s of ['Read the firmware hardware monitor under load', 'Run a full memory test', 'Read the system event log', 'clogged with dust', 'clean the heatsink']) assert.ok(report.includes(s), `report includes "${s}"`);
    assert.ok(!report.includes('Measure the power supply rails'), 'the report lists only checks actually run');
    assert.match(report, /Attempts: 2/);
    await noSideScroll(page, 'lab F6 report');
    await shot(page, '04-lab-f6-report.png');
    await page.click('[data-print]');
    await page.click('[data-print]');
    assert.equal(await page.evaluate(() => window.__printed), 2);
    await page.waitForTimeout(300);
    assert.equal(eventsBy('hq_report_export', 'newsletter'), 1, 'two prints of one report count once');
    await page.click('[data-share]');
    await page.waitForSelector('[data-share-url]');
    const url = await page.inputValue('[data-share-url]');
    shareSecret = /#share=([A-Za-z0-9_-]+)$/.exec(url)[1];
    learnerASession = (await call('GET', `/v1/hq/lab/${LAB}`, 'learner_a')).data.me.run.session_id;
    await context.close();
  });

  await check('shared report: redacted for anyone with the link, gone once revoked', async () => {
    const { page, context } = await phone(null);
    await page.goto(labUrl(`#share=${shareSecret}`));
    await page.waitForSelector('[data-report][data-redacted="1"]');
    const text = await page.textContent('[data-report]');
    assert.ok(!text.includes(learnerASession) && !text.includes(U.learner_a) && !/Timeline/.test(text), 'no session, account or timeline in the shared copy');
    await shot(page, '05-shared-report.png');
    const api = await call('GET', `/v1/hq/lab/shared/${shareSecret}`);
    assert.ok(!JSON.stringify(api.data).includes(U.learner_a) && !('session_id' in api.data.report) && !('timeline' in api.data.report));
    const shares = (await call('GET', `/v1/hq/lab/${LAB}`, 'learner_a')).data.me.run.shares;
    assert.equal((await call('POST', `/v1/hq/lab/${LAB}/report/share/${shares[0].id}/revoke`, 'learner_a', {})).status, 200);
    await page.reload();
    await page.waitForSelector('[data-state="share_gone"]');
    assert.equal((await call('GET', `/v1/hq/lab/shared/${shareSecret}`)).status, 404);
    await context.close();
  });

  await check('private report: signed out is refused; another account never reaches it', async () => {
    assert.equal((await call('GET', `/v1/hq/lab/${LAB}/report?session=${learnerASession}`)).status, 401);
    const other = await call('GET', `/v1/hq/lab/${LAB}/report?session=${learnerASession}`, 'learner_b');
    assert.equal(other.status, 404);
    const share = await call('POST', `/v1/hq/lab/${LAB}/report/share`, 'learner_b', { session_id: learnerASession });
    assert.equal(share.status, 404, 'nobody shares someone else\'s report');
    const shares = (await call('GET', `/v1/hq/lab/${LAB}`, 'learner_a')).data.me.run.shares;
    assert.equal(shares.length, 0);
  });

  /* ================= 2. partner request → owner quote → accept → payment → schedule ================= */
  await check('partner: the pilot request form on a phone persists the request and the CRM lead', async () => {
    const { page, context } = await phone(null);
    await page.goto(`${SITE}/hq/?src=district-mailer#pilot`);
    await page.waitForSelector('[data-pilot-form]');
    await page.fill('[name="org_name"]', 'Fictional Valley High School');
    await page.selectOption('[name="org_type"]', 'school');
    await page.fill('[name="contact_name"]', 'Pat Example');
    await page.fill('[name="contact_email"]', 'pat@valley-high.example');
    await page.fill('[name="seat_count"]', '40');
    await page.click('[data-pilot-form] button[type=submit]');
    await page.waitForSelector('[data-pilot-status].err');
    assert.match(await page.textContent('[data-pilot-status]'), /between 1 and 30/, 'the owner\'s seat limits are enforced');
    await page.fill('[name="seat_count"]', '12');
    await page.fill('[name="preferred_start"]', '2027-01-11');
    await page.fill('[name="schedule_notes"]', 'Tuesdays and Thursdays, 2-4 pm Eastern');
    await page.check('[name="equipment_loan_interest"]');
    await page.fill('[name="equipment_notes"]', 'Six workstations for the shop class');
    await noSideScroll(page, 'pilot form');
    await shot(page, '06-pilot-form.png');
    await page.click('[data-pilot-form] button[type=submit]');
    await page.waitForSelector('[data-pilot-sent]');
    requestId = psql("select id from public.hq_pilot_requests where contact_email = 'pat@valley-high.example'");
    assert.ok(requestId);
    assert.equal(psql(`select status||'|'||seat_count||'|'||equipment_loan_interest||'|'||source from public.hq_pilot_requests where id = '${requestId}'`), 'inquiry|12|true|district-mailer');
    assert.equal(psql(`select count(*) from public.leads l join public.hq_pilot_requests r on r.lead_id = l.id where r.id = '${requestId}' and l.want = 'hq-cohort-pilot'`), '1');
    assert.equal(eventsBy('hq_pilot_inquiry', 'district-mailer'), 1);
    await context.close();
  });

  await check('owner: quotes without an invented price; partner accepts; checkout says exactly why it cannot run', async () => {
    const { page, context } = await phone('owner');
    await page.goto(`${SITE}/hq/`);
    await page.waitForSelector(`[data-request="${requestId}"]`, { state: 'attached' });
    await page.evaluate(() => { document.querySelector('[data-owner]').open = true; });
    const form = `[data-quote-form="${requestId}"]`;
    assert.equal(await page.getAttribute(`${form} [name="total_cents"]`, 'required'), '', 'with no price set, the owner must type the total');
    await page.fill(`${form} [name="total_cents"]`, '180000');
    await page.click(`${form} button[type=submit]`);
    await page.waitForSelector('[data-quote-link] input');
    const link = await page.inputValue('[data-quote-link] input');
    quoteSecret = /#quote=([A-Za-z0-9_-]+)$/.exec(link)[1];
    await noSideScroll(page, 'owner dashboard');
    await shot(page, '07-owner-quote.png');
    await context.close();
    const partner = await phone(null);
    await partner.page.goto(`${SITE}/hq/index.html#quote=${quoteSecret}`);
    await partner.page.waitForSelector('[data-quote-state="quoted"]');
    await partner.page.click('[data-accept]');
    await partner.page.waitForSelector('[data-quote-state="accepted"]');
    assert.equal(await partner.page.getAttribute('[data-checkout-blocked]', 'data-checkout-blocked'), 'no_price_configured');
    await shot(partner.page, '08-quote-accepted-blocked.png');
    const blocked = await call('POST', `/v1/hq/pilot/quote/${quoteSecret}/checkout`, null, {});
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.detail.blocked_by, 'no_price_configured');
    await partner.context.close();
  });

  await check('payment: owner sets a price and switches checkout on; test-mode checkout completes and is verified', async () => {
    let r = await call('POST', '/v1/hq/admin/pilot/settings', 'owner', { checkout_enabled: true });
    assert.equal(r.status, 409, 'checkout cannot be switched on without a price');
    r = await call('POST', '/v1/hq/admin/pilot/settings', 'owner', { price_per_seat_cents: 15000 });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', `/v1/hq/pilot/quote/${quoteSecret}`)).data.quote.checkout.blocked_by, 'checkout_disabled_by_owner');
    r = await call('POST', '/v1/hq/admin/pilot/settings', 'owner', { checkout_enabled: true });
    assert.equal(r.status, 200);
    const { page, context } = await phone(null);
    await page.goto(`${SITE}/hq/index.html#quote=${quoteSecret}`);
    await page.waitForSelector('[data-pay]');
    await page.click('[data-pay]');
    await page.waitForSelector('[data-test-pay]');
    assert.match(await page.textContent('body'), /1800\.00 USD/, 'the quoted total, set by the owner, is what checkout charges');
    await shot(page, '09-stripe-test-standin.png');
    await page.click('[data-test-pay]');
    await page.waitForURL(/checkout=done/);
    await page.goto(`${SITE}/hq/index.html#quote=${quoteSecret}`);
    await page.waitForSelector('[data-payment="paid"]');
    assert.match(await page.textContent('[data-quote-state]'), /test mode, no real charge/);
    await shot(page, '10-quote-paid-test.png');
    await context.close();
    assert.equal(psql(`select payment_status||'|'||payment_livemode||'|'||(paid_at is not null) from public.hq_pilot_requests where id = '${requestId}'`), 'paid|false|true');
    const session = [...s.sessions.values()][0];
    assert.equal(session.metadata.offering, 'hq-cohort-pilot');
    assert.equal(session.metadata.hq_pilot_request_id, requestId);
    assert.equal(session.amount_total, 180000);
    assert.match(session.idempotency_key, new RegExp(`^hq-pilot:${requestId}:`));
    assert.match(session.success_url, /^https:\/\/[a-z.]+\/hq\/index\.html\?checkout=done#pilot$/, 'Stripe returns to the platform\'s own page; no quote secret goes to Stripe');
    assert.ok(!session.success_url.includes(quoteSecret) && !session.cancel_url.includes(quoteSecret));
    assert.equal((await call('POST', `/v1/hq/pilot/quote/${quoteSecret}/checkout`, null, {})).data.detail.blocked_by, 'already_paid');
  });

  await check('owner schedules the pilot: partner org, cohort, seat limit from the quote, facilitator', async () => {
    const r = await call('POST', `/v1/hq/admin/pilot/requests/${requestId}/schedule`, 'owner', { starts_on: '2027-01-11', ends_on: '2027-02-12', facilitator_user_id: U.facilitator_a });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    pilotA = r.data.pilot.id;
    assert.equal(r.data.pilot.seat_limit, 12);
    assert.equal(psql(`select r.status||'|'||o.kind||'|'||o.name from public.hq_pilot_requests r join public.hq_pilot_cohorts c on c.id = r.pilot_cohort_id join public.orgs o on o.id = c.org_id where r.id = '${requestId}'`), 'scheduled|business|Fictional Valley High School');
    assert.equal(psql(`select l.status from public.leads l join public.hq_pilot_requests r on r.lead_id = l.id where r.id = '${requestId}'`), 'booked');
    /* a second organization's pilot, for the isolation checks */
    const req2 = await call('POST', '/v1/hq/pilot/requests', null, { org_name: 'Fictional Fix-It Repair', org_type: 'repair_shop', contact_name: 'Sam Example', contact_email: 'sam@fixit.example', seat_count: 3, source: 'direct' });
    await call('POST', `/v1/hq/admin/pilot/requests/${req2.data.request_id}/quote`, 'owner', { seat_count: 3 });
    const q2 = psql(`select quote_total_cents from public.hq_pilot_requests where id = '${req2.data.request_id}'`);
    assert.equal(q2, '45000', 'with a price set, the quote is seats × price');
    psql(`update public.hq_pilot_requests set status = 'accepted', accepted_at = now() where id = '${req2.data.request_id}'`);
    const r2 = await call('POST', `/v1/hq/admin/pilot/requests/${req2.data.request_id}/schedule`, 'owner', { facilitator_user_id: U.facilitator_b });
    pilotB = r2.data.pilot.id;
    assert.equal(psql(`select count(distinct org_id) from public.hq_pilot_cohorts`), '2');
  });

  /* ================= 3. assigned learner → facilitator feedback ================= */
  await check('owner grants seats on the phone dashboard; the seat limit and M Account rule hold', async () => {
    const { page, context } = await phone('owner');
    await page.goto(`${SITE}/hq/`);
    await page.waitForSelector(`[data-seat-form="${pilotA}"]`, { state: 'attached' });
    await page.evaluate(() => { document.querySelector('[data-owner]').open = true; });
    await page.fill(`[data-seat-form="${pilotA}"] [name="user_id"]`, U.learner_c);
    await page.click(`[data-seat-form="${pilotA}"] button`);
    await page.waitForSelector(`[data-pilot-id="${pilotA}"] [data-revoke-seat]`);
    await noSideScroll(page, 'owner pilots');
    await shot(page, '11-owner-seats.png');
    await context.close();
    assert.equal((await call('POST', `/v1/hq/admin/pilots/${pilotA}/seats`, 'owner', { user_id: U.no_m_account })).data.detail.state, 'no_m_account');
    assert.equal((await call('POST', `/v1/hq/admin/pilots/${pilotB}/seats`, 'owner', { user_id: U.learner_b })).status, 200);
    for (const u of [U.learner_a, U.owner]) await call('POST', `/v1/hq/admin/pilots/${pilotB}/seats`, 'owner', { user_id: u });
    assert.equal((await call('POST', `/v1/hq/admin/pilots/${pilotB}/seats`, 'owner', { user_id: U.facilitator_a })).data.detail.state, 'seats_full', 'three seats in pilot B are all taken');
  });

  await check('assigned learner runs the lab for their pilot', async () => {
    const { page, context } = await phone('learner_c');
    await page.goto(labUrl());
    await page.waitForSelector('[data-pilot]');
    await page.selectOption('[data-pilot]', pilotA);
    await page.check('[data-ack]');
    await page.click('[data-checkin]');
    await page.waitForSelector('[data-checks]');
    for (const c of ['hw-monitor', 'event-log', 'inspect-cooler']) { await page.click(`[data-run-check="${c}"]`); await page.waitForSelector(`[data-check="${c}"][data-ran="1"]`); }
    await page.check('input[name="dx"][value="cpu-overheating-dust"]'); await page.click('[data-diagnose]'); await page.waitForSelector('[data-dx-done]');
    await page.check('input[name="fx"][value="clean-cooler-repaste"]'); await page.click('[data-fix]'); await page.waitForSelector('[data-finish]');
    await page.click('[data-finish]'); await page.waitForSelector('[data-report]');
    learnerCSession = (await call('GET', `/v1/hq/lab/${LAB}`, 'learner_c')).data.me.run.session_id;
    assert.equal(psql(`select pilot_cohort_id from public.hq_lab_runs where session_id = '${learnerCSession}'`), pilotA);
    assert.equal(psql(`select auto_total from public.hq_lab_runs where session_id = '${learnerCSession}'`), '12');
    await context.close();
  });

  await check('facilitator reviews the evidence, grades with the versioned rubric and issues the completion record', async () => {
    const { page, context } = await phone('facilitator_a');
    await page.goto(`${SITE}/hq/`);
    await page.waitForSelector(`[data-review="${learnerCSession}"]`, { state: 'attached' });
    await page.evaluate(() => { document.querySelector('[data-facilitate]').open = true; });
    await page.click(`[data-review="${learnerCSession}"]`);
    await page.waitForSelector(`[data-grade="${learnerCSession}"]`);
    assert.match(await page.textContent('[data-review-panel]'), /hq\.lab\.check/, 'the evidence chain is shown');
    await page.selectOption(`[data-grade="${learnerCSession}"] [name="efficiency"]`, '2');
    await page.fill(`[data-grade="${learnerCSession}"] [name="feedback"]`, 'Clean evidence trail. Next time, note the idle temperature before loading the CPU.');
    await page.click(`[data-grade="${learnerCSession}"] button`);
    await page.waitForSelector(`[data-complete="${learnerCSession}"]`);
    await page.click(`[data-complete="${learnerCSession}"]`);
    await page.waitForSelector('[data-fac-status].ok');
    await noSideScroll(page, 'facilitator panel');
    await shot(page, '12-facilitator.png');
    await context.close();
    assert.equal(psql(`select rubric_id||'|'||rubric_version||'|'||total||'/'||max_total from public.hq_lab_grades where session_id = '${learnerCSession}'`), 'hq-diagnose-rubric|1.0.0|11/12');
    assert.equal(psql(`select count(*) from public.hq_lab_completions where session_id = '${learnerCSession}' and revoked_at is null`), '1');
    const learner = await phone('learner_c');
    await learner.page.goto(labUrl());
    await learner.page.waitForSelector('[data-feedback]');
    assert.match(await learner.page.textContent('[data-feedback]'), /idle temperature/);
    assert.match(await learner.page.textContent('[data-completion]'), /not a certification/);
    await shot(learner.page, '13-learner-feedback.png');
    await learner.context.close();
  });

  /* ================= 4. isolation, revocation, roles ================= */
  await check('cross-org: facilitator B never reaches pilot A; a learner never enters another pilot', async () => {
    const list = await call('GET', '/v1/hq/facilitate', 'facilitator_b');
    assert.deepEqual(list.data.pilots.map((p) => p.id), [pilotB]);
    assert.ok(!JSON.stringify(list.data).includes(learnerCSession));
    assert.equal((await call('GET', `/v1/hq/facilitate/runs/${learnerCSession}`, 'facilitator_b')).status, 404);
    assert.equal((await call('POST', `/v1/hq/facilitate/runs/${learnerCSession}/grade`, 'facilitator_b', { scores: { evidence: 0, diagnosis: 0, fix: 0, efficiency: 0 }, feedback: 'Sneaky' })).status, 404);
    assert.equal((await call('GET', '/v1/hq/facilitate', 'learner_a')).status, 403, 'a learner is not a facilitator');
    assert.equal((await call('POST', `/v1/hq/lab/${LAB}/checkin`, 'learner_b', { synthetic_ack: true, pilot_id: pilotA })).status, 403);
  });

  await check('revoked seat: the pilot run stops on the next call; the record and the free lab stay', async () => {
    assert.equal((await call('POST', `/v1/hq/lab/${LAB}/checkin`, 'learner_b', { synthetic_ack: true, pilot_id: pilotB })).status, 200);
    assert.equal((await call('POST', `/v1/hq/lab/${LAB}/check`, 'learner_b', { pilot_id: pilotB, check_id: 'hw-monitor' })).status, 200);
    assert.equal((await call('POST', `/v1/hq/admin/pilots/${pilotB}/seats/${U.learner_b}/revoke`, 'owner', {})).status, 200);
    const r = await call('POST', `/v1/hq/lab/${LAB}/check`, 'learner_b', { pilot_id: pilotB, check_id: 'event-log' });
    assert.equal(r.status, 403); assert.equal(r.data.detail.reason, 'revoked');
    assert.equal((await call('GET', `/v1/hq/lab/${LAB}`, 'learner_b')).data.me.run.seat, 'revoked');
    assert.equal(psql(`select count(*) from public.learning_evidence_events e join public.hq_lab_runs r on r.session_id = e.session_id where r.user_id = '${U.learner_b}'`), '2', 'nothing recorded was deleted');
    assert.equal((await call('POST', `/v1/hq/lab/${LAB}/checkin`, 'learner_b', { synthetic_ack: true })).status, 200, 'the free lab is still open to them');
    const { page, context } = await phone('learner_b');
    await page.goto(labUrl());
    await page.waitForSelector('[data-checks]');
    assert.equal(await page.$('[data-seat-revoked]'), null, 'the free run is not the revoked one');
    await context.close();
  });

  await check('owner-only operations refuse everyone else; quote links do not leak across requests', async () => {
    for (const [m, p] of [['GET', '/v1/hq/admin/pilots'], ['GET', '/v1/hq/admin/funnel'], ['POST', '/v1/hq/admin/pilot/settings'], ['POST', `/v1/hq/admin/pilots/${pilotA}/seats`]]) {
      assert.equal((await call(m, p, null, m === 'POST' ? {} : undefined)).status, 401, `${m} ${p} signed out`);
      assert.equal((await call(m, p, 'facilitator_a', m === 'POST' ? {} : undefined)).status, 403, `${m} ${p} facilitator`);
    }
    assert.equal((await call('GET', '/v1/hq/pilot/quote/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')).status, 404);
  });

  await check('funnel: deduplicated, privacy-respecting, counts and conversion by source, no evidence or payment detail', async () => {
    const before = events('hq_tour_view');
    const visit = 'c0ffee00-0000-4000-8000-00000000abcd';
    await call('POST', '/v1/hq/funnel/tour', null, { visit, source: 'dedupe' });
    await call('POST', '/v1/hq/funnel/tour', null, { visit, source: 'dedupe' });
    assert.equal(events('hq_tour_view'), before + 1, 'the same visit counts once');
    const gpc = await call('POST', '/v1/hq/funnel/tour', null, { visit: 'c0ffee00-0000-4000-8000-00000000beef', source: 'gpc' }, { 'sec-gpc': '1' });
    assert.equal(gpc.data.counted, false);
    assert.equal(eventsBy('hq_tour_view', 'gpc'), 0);
    const starts = events('hq_lab_start');
    await call('POST', `/v1/hq/lab/${LAB}/checkin`, 'learner_b', { synthetic_ack: true });
    assert.equal(events('hq_lab_start'), starts, 'resuming a run is not a new start');
    assert.equal(psql("select count(*) from public.events where props->>'funnel' = 'hq' and (props - 'funnel' - 'source') <> '{}'::jsonb"), '0', 'props carry only the funnel tag and the source');
    assert.equal(psql("select count(*) from public.events where props->>'funnel' = 'hq' and uid is not null"), '0', 'no account on a funnel row');
    const f = await call('GET', '/v1/hq/admin/funnel', 'owner');
    const news = f.data.funnel.sources.find((x) => x.source === 'newsletter');
    assert.deepEqual(news.counts, { hq_tour_view: 1, hq_lab_start: 1, hq_lab_complete: 1, hq_report_export: 2, hq_pilot_inquiry: 0 });
    assert.equal(news.conversion.tour_to_lab_start, 100);
    assert.equal(f.data.funnel.sources.find((x) => x.source === 'district-mailer').counts.hq_pilot_inquiry, 1);
    const { page, context } = await phone('owner');
    await page.goto(`${SITE}/hq/`);
    await page.waitForSelector('[data-funnel-source="newsletter"]', { state: 'attached' });
    await page.evaluate(() => { document.querySelector('[data-owner]').open = true; document.querySelector('[data-owner-funnel]').scrollIntoView(); });
    await noSideScroll(page, 'owner funnel');
    await shot(page, '14-owner-funnel.png');
    await context.close();
  });

  await check('audit: every owner, facilitator and learner write is in control_audit under hq.stations', async () => {
    const got = psql("select string_agg(distinct event, ',' order by event) from public.control_audit where capability = 'hq.stations'").split(',');
    for (const e of ['hq.lab.checked_in', 'hq.lab.completed', 'hq.lab.report_shared', 'hq.lab.report_share_revoked', 'hq.pilot.requested', 'hq.pilot.quoted', 'hq.pilot.quote_accepted', 'hq.pilot.checkout_opened', 'hq.pilot.paid', 'hq.pilot.settings_changed', 'hq.pilot.scheduled', 'hq.pilot.seat_granted', 'hq.pilot.seat_revoked', 'hq.lab.graded', 'hq.lab.completion_issued']) assert.ok(got.includes(e), `${e} audited`);
    assert.equal(psql("select count(*) from public.control_audit where detail::text ~* '(4242|card|cvc|clogged|overheating)'"), '0', 'no card or evidence detail in the ledger');
  });

  await check('no page errors', async () => { assert.deepEqual(pageErrors, []); });
} finally {
  writeFileSync(join(OUT, 'hq-funnel-e2e-results.json'), JSON.stringify({
    at: new Date().toISOString(), commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
    passed: results.filter((r) => r.ok).length, total: results.length, results, page_errors: pageErrors,
    postgrest_requests: s.restRequests.length, stripe: 'local TEST stand-in (no Stripe network call, no money)',
  }, null, 2));
  await browser.close();
  await s.close();
}
console.log(`\nhq funnel e2e: ${results.filter((r) => r.ok).length}/${results.length}`);
