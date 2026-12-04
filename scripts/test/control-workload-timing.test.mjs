import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openControl, ready, session } from './support/control-room-page.mjs';

const stamp = (offset) => new Date(Date.now() - offset * 1000).toISOString();
const workload = '#system:workload';
async function openWorkload(rows) {
  const page = await openControl({ hash: workload, storage: new Map([['mccdb_session', session('owner-a')]]),
    hold: (request) => request.url.includes('ops_agent_jobs?') });
  page.override((request) => request.url.includes('ops_agent_jobs?'), () => rows);
  // A request that already entered the fixture handler can have captured its
  // answer before the override. Let it settle, then test via the refresh UI.
  for (const hold of page.holds) hold.release();
  assert.ok(await ready(page, 'AVOCADO-operator'));
  await page.click('refresh');
  await page.settle();
  return page;
}

test('the Workload entry point separates real timing, age, and missing telemetry', async () => {
  const page = await openWorkload([
    { id:'complete', status:'done', job_type:'complete_task', created_at:stamp(180), started_at:stamp(150), finished_at:stamp(60), updated_at:stamp(10), attempts:1, max_attempts:3 },
    { id:'legacy', status:'done', job_type:'legacy_task', created_at:stamp(180), updated_at:stamp(1), attempts:1, max_attempts:3 },
    { id:'running', status:'running', job_type:'running_task', created_at:stamp(60), locked_at:stamp(30), updated_at:stamp(30), locked_by:'LEASE-SECRET', attempts:1 },
    { id:'queued', status:'queued', job_type:'queued_task', created_at:stamp(15), attempts:0, max_attempts:3 },
    { id:'retry', status:'queued', job_type:'retry_task', created_at:stamp(75), attempts:1, max_attempts:3 }
  ]);
  const html = page.surface();
  assert.match(html, /<th>Created<\/th>/);
  assert.doesNotMatch(html, /<th>Started<\/th>/);
  assert.match(html, /Complete Task[\s\S]*?Queue wait: 30\.0s<br>Run time: 1m 30s<br>Total time: 2m/);
  assert.match(html, /Legacy Task[\s\S]*?Queue wait: Not recorded<br>Run time: Not recorded<br>Total time: Not recorded/);
  assert.match(html, /Running Task[\s\S]*?Running so far: Not recorded<br>Total time: Not recorded<br>Age at refresh:/);
  assert.match(html, /Queued Task[\s\S]*?Queued so far: 15\.[0-9]s/);
  assert.match(html, /Retry Task[\s\S]*?Queue wait: Not recorded/);
  assert.doesNotMatch(html, /LEASE-SECRET/);
  assert.match(html, /200 newest Core jobs[\s\S]*?150 matching rows/);
  assert.match(html, /Not connected to this view:[\s\S]*?Creator Suite and HQ renders, GIS and Globe jobs/);
  const orgReads = page.reads('owner-a').filter((r) => r.url.includes('ops_agent_jobs?'));
  assert.ok(orgReads.length >= 2);
  assert.ok(orgReads.every((r) => new URL(r.url).searchParams.get('org_id') === 'eq.org-avocado'));

  await page.click('inspect-job', 'legacy');
  assert.match(page.el('crInspectorBody').textContent, /Run time\s+Not recorded/);
  assert.match(page.el('crInspectorBody').textContent, /Last updated/);
});

test('running elapsed time uses recorded start and rejects impossible ordering', async () => {
  const page = await openWorkload([
    { id:'running-valid', status:'running', job_type:'valid_task', created_at:stamp(30), started_at:stamp(20), locked_at:stamp(5), attempts:1 },
    { id:'invalid', status:'failed', job_type:'invalid_task', created_at:stamp(5), started_at:stamp(10), finished_at:stamp(8), attempts:1 },
    { id:'blocked', status:'blocked', job_type:'blocked_task', created_at:stamp(30), attempts:0 }
  ]);
  assert.match(page.surface(), /Valid Task[\s\S]*?Queue wait: 10\.0s<br>Running so far: 20\.[0-9]s/);
  assert.match(page.surface(), /Invalid Task[\s\S]*?Queue wait: Not recorded<br>Run time: Not recorded<br>Total time: Not recorded/);
  const button = page.el('crSurface').querySelector('[data-job-filter="blocked"]');
  button.click();
  await page.settle();
  assert.match(page.surface(), /Blocked Task/);
  assert.doesNotMatch(page.surface(), /Valid Task/);
});

test('signed-out Control never reads or displays a private Workload snapshot', async () => {
  const page = await openControl({ hash: workload });
  await page.settle();
  assert.ok(page.gateShown());
  assert.ok(!page.fetchLog.some((r) => r.url.includes('ops_agent_jobs?')));
  assert.doesNotMatch(page.dom(), /Core workload \(ops_agent_jobs\)/);
});
