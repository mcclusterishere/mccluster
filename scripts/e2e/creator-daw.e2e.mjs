// Creator Studio DAW and Floor 4, end to end, against the local staging stack (scripts/staging/hq-funnel/serve.mjs:
// the pending migrations on a throwaway PostgreSQL, the repository's PostgREST subset, a private Storage double, the
// real Worker handler and the real pages in Chromium with a fake microphone).
//
// The flow: enter by the Floor 4 microphone (f4-recording-room, the route the 3D vocal-rig screen opens), import a
// beat, record two vocal takes (and retry one), place and trim a take at the edit desk, adjust the mix, save,
// reopen the same project through Creator Studio, export a stereo WAV and play it back. Then: permissions, private
// audio, reload, timestamped review, the release path to the Release Wall and Music's Tracks view, and every
// Floor 4 station's view of the same project.
//
// Usage (see serve.mjs for the prerequisites):
//   PGHOST=127.0.0.1 PGPORT=5497 PGUSER=postgres HQ_STAGING_PG=/tmp/hqpg HQ_E2E_OUT=/path/to/out node scripts/e2e/creator-daw.e2e.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { startStaging } from '../staging/hq-funnel/serve.mjs';
import { encodeWav, readWavHeader } from '../../js/creator-daw/session.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.HQ_E2E_OUT || join(ROOT, '.creator-daw-e2e');
mkdirSync(OUT, { recursive: true });
const results = [];
const check = async (name, fn) => {
  try { await fn(); results.push({ name, ok: true }); console.log('ok   ', name); }
  catch (e) { results.push({ name, ok: false, error: e.message }); console.log('FAIL ', name, '\n     ', e.message); throw e; }
};

/* a short original beat: 4 bars at 90 BPM, kick on the beat, hats on the off-beats, stereo WAV */
function beatWav() {
  const sr = 44100, bpm = 90, beats = 16, len = Math.round(beats * 60 / bpm * sr);
  const L = new Float32Array(len), R = new Float32Array(len);
  for (let b = 0; b < beats; b++) {
    const k = Math.round(b * 60 / bpm * sr);
    for (let i = 0; i < 9000 && k + i < len; i++) { const env = Math.exp(-i / 2200); const v = Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-i / 600)) * i / sr) * env * 0.8; L[k + i] += v; R[k + i] += v; }
    const h = Math.round((b + 0.5) * 60 / bpm * sr);
    for (let i = 0; i < 1500 && h + i < len; i++) { const v = (Math.random() * 2 - 1) * Math.exp(-i / 300) * 0.25; L[h + i] += v * 0.6; R[h + i] += v; }
  }
  return Buffer.from(encodeWav(L, R, sr));
}

const s = await startStaging({ db: 'creator_daw_staging', sitePort: 4181, apiPort: 8794, supaPort: 8795, restPort: 8796, stripePort: 8797, log: () => {} });
const { call, SITE, U, TOKENS, psql } = s;
const browser = await chromium.launch({ headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
const pageErrors = [];
async function open(who, { width = 390, height = 844 } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 700, hasTouch: width < 700, permissions: ['microphone'] });
  if (who) await context.addInitScript(([t, id]) => { try { localStorage.setItem('mccdb_session', JSON.stringify({ access_token: t, refresh_token: 'staging-no-refresh', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 80000, user: { id } })); } catch (e) {} }, [TOKENS[who], U[who]]);
  /* a returning visitor who already agreed to the privacy notice (js/live-content.js, version 2026-10-19) */
  await context.addInitScript(() => { try { localStorage.setItem('mcc_privacy_ack', JSON.stringify({ version: '2026-10-19', accepted_at: new Date().toISOString() })); } catch (e) {} });
  /* count every microphone request: none may happen until the person presses Record or Monitor */
  await context.addInitScript(() => {
    window.__gum = 0;
    const md = navigator.mediaDevices;
    if (md && md.getUserMedia) { const orig = md.getUserMedia.bind(md); md.getUserMedia = (c) => { window.__gum += 1; return orig(c); }; }
  });
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (route) => {
    const u = new URL(route.request().url());
    /* the shared sign-in (js/mcc-auth.js) confirms the session with Supabase Auth: the staging Auth double answers */
    if (u.hostname.endsWith('.supabase.co') && u.pathname.startsWith('/auth/v1/')) {
      const r = await fetch(`${s.supaUrl}${u.pathname}${u.search}`, { method: route.request().method(), headers: { authorization: route.request().headers().authorization || '' } });
      return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: Buffer.from(await r.arrayBuffer()) });
    }
    /* Music's public catalog reads (listen.js) go to the staging database instead of production */
    if (u.hostname.endsWith('.supabase.co') && u.pathname.startsWith('/rest/v1/') && route.request().method() === 'GET') {
      const r = await fetch(`${s.supaUrl}${u.pathname}${u.search}`, { headers: { apikey: s.SERVICE, authorization: `Bearer ${s.SERVICE}` } });
      return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: Buffer.from(await r.arrayBuffer()) });
    }
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${who || 'guest'}: ${e.message}`));
  return { context, page };
}
const shot = (page, name) => page.screenshot({ path: join(OUT, name), fullPage: false });
async function noSideScroll(page, label) {
  const m = await page.evaluate(() => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
  assert.equal(m.s, m.c, `${label}: scrollWidth ${m.s} != clientWidth ${m.c}`);
}
const station = (id) => `${SITE}/hq/station.html?id=${id}`;
const daw = (page) => page.evaluate(() => { const d = window.MCC_STUDIO_DAW; return d ? { version: d.state.baseVersion, dirty: d.state.dirty, session: d.session(), takes: d.state.data.takes } : null; });
const statusText = (page) => page.textContent('[data-daw-status]');

let projectId, beatFile, version1, version2, savedSession, masterId;
try {
  await check('owner sets up a private project and binds the Floor 4 objects to it', async () => {
    const p = await call('POST', '/v1/hq/admin/projects', 'owner', { title: 'Night Shift (demo)', synthetic: true });
    assert.equal(p.status, 200, JSON.stringify(p.data));
    projectId = p.data.project.id;
    assert.equal((await call('POST', `/v1/hq/admin/projects/${projectId}/members`, 'owner', { user_id: U.learner_a })).status, 200);
    for (const id of ['f4-recording-room', 'f4-edit-desk', 'f4-listening-wall', 'f4-archive', 'f4-brand-desk', 'f4-gear-locker']) {
      const b = await call('POST', `/v1/hq/admin/stations/${id}/binding`, 'owner', { target_id: projectId, enabled: true });
      assert.equal(b.status, 200, `${id}: ${JSON.stringify(b.data)}`);
    }
    const dir = await call('GET', '/v1/hq/stations', 'learner_a');
    const f4 = dir.data.floors.find((f) => f.id === 'F4').stations;
    for (const id of ['f4-recording-room', 'f4-edit-desk', 'f4-listening-wall', 'f4-archive', 'f4-brand-desk', 'f4-gear-locker', 'f4-release-wall', 'f4-release-control']) {
      assert.equal(f4.find((x) => x.id === id).status, 'live', id);
    }
    beatFile = join(OUT, 'demo-beat-90bpm.wav');
    writeFileSync(beatFile, beatWav());
  });

  await check('Floor 4 microphone: the vocal rig opens the project DAW at an armed vocal track; no microphone until Record', async () => {
    const { page, context } = await open('learner_a');
    await page.goto(station('f4-recording-room'));
    await page.waitForSelector('[data-daw-view="record"]');
    assert.equal(await page.getAttribute('[data-daw-project]', 'data-daw-project'), projectId);
    assert.match(await page.textContent('.daw-armed'), /Vocal\s*is armed/);
    assert.equal(await page.isDisabled('[data-act="record"]'), true, 'Record waits for consent');
    assert.equal(await page.evaluate(() => window.__gum), 0, 'no microphone request on load');
    assert.equal(await page.getAttribute('[data-creator-studio-link]', 'href'), `../creator.html?project=${projectId}&view=record`);
    await noSideScroll(page, 'record view 390');
    await shot(page, '01-f4-mic-record-view.png');

    /* import a beat */
    await page.setInputFiles('[data-daw-view="record"] [data-import]', beatFile);
    await page.waitForFunction(() => /Beat imported/.test(document.querySelector('[data-daw-status]').textContent), null, { timeout: 30000 });
    /* take 1 */
    await page.check('[data-consent]');
    await page.click('[data-act="record"]');
    await page.waitForSelector('[data-act="stoprec"]', { timeout: 15000 });
    await page.waitForTimeout(2500);
    await page.click('[data-act="stoprec"]');
    await page.waitForSelector('[data-take-preview]');
    await shot(page, '02-take-preview.png');
    await page.click('[data-act="keep"]');
    await page.waitForFunction(() => /Vocal take 1 saved/.test(document.querySelector('[data-daw-status]').textContent), null, { timeout: 30000 });
    /* a retry: recorded, then discarded, never uploaded */
    await page.click('[data-act="record"]');
    await page.waitForSelector('[data-act="stoprec"]', { timeout: 15000 });
    await page.waitForTimeout(1200);
    await page.click('[data-act="stoprec"]');
    await page.waitForSelector('[data-take-preview]');
    await page.click('[data-act="retry"]');
    await page.waitForSelector('[data-take-preview]', { state: 'detached' });
    /* take 2 */
    await page.click('[data-act="record"]');
    await page.waitForSelector('[data-act="stoprec"]', { timeout: 15000 });
    await page.waitForTimeout(2500);
    await page.click('[data-act="stoprec"]');
    await page.waitForSelector('[data-take-preview]');
    await page.click('[data-act="keep"]');
    await page.waitForFunction(() => /Vocal take 2 saved/.test(document.querySelector('[data-daw-status]').textContent), null, { timeout: 30000 });
    assert.ok(await page.evaluate(() => window.__gum) >= 3, 'the microphone opened only for the three recordings');
    const st = await daw(page);
    assert.equal(st.session.clips.filter((c) => c.kind === 'audio' && c.source.takeId).length, 2);
    assert.equal(st.session.clips.filter((c) => c.source.assetId).length, 1, 'the beat is on the timeline');
    assert.equal(psql(`select count(*) from public.creator_studio_takes where project_id = '${projectId}' and status = 'ready'`), '2', 'two takes kept; the retry was never stored');
    await page.click('[data-act="save"]');
    await page.waitForFunction(() => /Saved as version 1/.test(document.querySelector('[data-daw-status]').textContent));
    version1 = (await daw(page)).version;
    assert.equal(version1, 1);
    await shot(page, '03-two-takes-saved.png');
    await context.close();
  });

  await check('edit desk: arrangement of the same project; place and trim a take by dragging; undo/redo', async () => {
    const { page, context } = await open('learner_a', { width: 1280, height: 860 });
    await page.goto(station('f4-edit-desk'));
    await page.waitForSelector('[data-daw-view="arrange"]');
    assert.equal(await page.getAttribute('[data-daw-project]', 'data-daw-project'), projectId);
    const before = (await daw(page)).session;
    const take = before.clips.find((c) => c.source.takeId && c.name === 'Vocal take 1');
    const clip = page.locator(`[data-clip="${take.id}"]`);
    await clip.scrollIntoViewIfNeeded();
    const box = await clip.boundingBox();
    /* move the take two beats later (24 px per beat) */
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 24, box.y + box.height / 2, { steps: 4 }); await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2, { steps: 4 }); await page.mouse.up();
    await page.waitForFunction((id) => window.MCC_STUDIO_DAW.session().clips.find((c) => c.id === id).startBeat !== undefined, take.id);
    let now = (await daw(page)).session.clips.find((c) => c.id === take.id);
    assert.equal(now.startBeat, take.startBeat + 2, `moved two beats, snapped (was ${take.startBeat}, now ${now.startBeat}, track ${now.trackId === take.trackId})`);
    /* trim the end by one beat */
    await page.locator(`[data-clip="${take.id}"]`).scrollIntoViewIfNeeded();
    const box2 = await page.locator(`[data-clip="${take.id}"] [data-trim="end"]`).boundingBox();
    await page.mouse.move(box2.x + 4, box2.y + 10); await page.mouse.down(); await page.mouse.move(box2.x - 10, box2.y + 10, { steps: 3 }); await page.mouse.move(box2.x - 20, box2.y + 10, { steps: 3 }); await page.mouse.up();
    now = (await daw(page)).session.clips.find((c) => c.id === take.id);
    assert.ok(now.lengthSec < take.lengthSec, 'trimmed shorter');
    assert.equal(now.offsetSec, 0); assert.equal(now.sourceSec, take.sourceSec, 'the take itself is unchanged');
    await page.click('[data-act="undo"]');
    assert.equal((await daw(page)).session.clips.find((c) => c.id === take.id).lengthSec, take.lengthSec, 'undo restores the length');
    await page.click('[data-act="redo"]');
    assert.equal((await daw(page)).session.clips.find((c) => c.id === take.id).lengthSec, now.lengthSec, 'redo trims again');
    await shot(page, '04-edit-desk-arrange.png');

    /* the mix: the edit desk owns the mixer */
    await page.click('[data-view="mixer"]');
    await page.waitForSelector('[data-daw-view="mixer"]');
    const vocal = before.tracks.find((t) => t.name === 'Vocal');
    const setRange = async (sel, v) => { await page.$eval(sel, (el, val) => { el.value = String(val); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v); };
    await setRange(`[data-mix="volumeDb"][data-track="${vocal.id}"]`, -3);
    await setRange(`[data-mix="pan"][data-track="${vocal.id}"]`, 0.2);
    await page.$eval(`[data-strip="${vocal.id}"] details`, (d) => { d.open = true; });
    await setRange(`[data-eq="midDb"][data-track="${vocal.id}"]`, 2.5);
    await setRange(`[data-comp="thresholdDb"][data-track="${vocal.id}"]`, -24);
    const beat = before.tracks.find((t) => t.kind === 'beat');
    await setRange(`[data-mix="volumeDb"][data-track="${beat.id}"]`, -6);
    const mixed = (await daw(page)).session.tracks.find((t) => t.id === vocal.id);
    assert.deepEqual([mixed.volumeDb, mixed.pan, mixed.eq.midDb, mixed.comp.thresholdDb, mixed.comp.on], [-3, 0.2, 2.5, -24, true]);
    await page.click('[data-act="play"]');
    await page.waitForTimeout(1200);
    const level = await page.evaluate(async (id) => { let m = 0; for (let i = 0; i < 20; i++) { m = Math.max(m, window.MCC_STUDIO_DAW.engine.level(id)); await new Promise((r) => setTimeout(r, 50)); } return m; }, beat.id);
    if (!(level > 0.001)) console.log('  diag', JSON.stringify(await page.evaluate(() => { const d = window.MCC_STUDIO_DAW; return { buffers: [...d.buffers.keys()], state: d.engine.ctx && d.engine.ctx.state, playing: d.engine.playing, pos: d.engine.position(), clips: d.session().clips.map((c) => [c.name, c.startBeat]) }; })));
    await page.click('[data-act="stop"]');
    assert.ok(level > 0.001, `the beat track's meter moves during playback (${level})`);
    await shot(page, '05-mixer.png');
    await page.click('[data-act="save"]');
    await page.waitForFunction(() => /Saved as version 2/.test(document.querySelector('[data-daw-status]').textContent));
    version2 = 2;
    savedSession = (await daw(page)).session;
    await context.close();
  });

  await check('reopen through Creator Studio: the same project, version 2, the Floor 4 takes and the trimmed clip', async () => {
    const { page, context } = await open('learner_a', { width: 1280, height: 860 });
    await page.goto(`${SITE}/creator.html`);
    await page.waitForSelector(`[data-studio-project="${projectId}"]`);
    await page.click(`[data-studio-project="${projectId}"] a[href*="view=arrange"]`);
    await page.waitForSelector('[data-daw-view="arrange"]');
    const st = await daw(page);
    assert.equal(st.version, version2);
    assert.deepEqual(st.session.clips, savedSession.clips, 'clip positions and trims survive save and reopen');
    assert.deepEqual(st.session.tracks.map((t) => [t.volumeDb, t.pan]), savedSession.tracks.map((t) => [t.volumeDb, t.pan]));
    assert.deepEqual(st.takes.map((t) => t.label).sort(), ['Vocal take 1', 'Vocal take 2'], 'the takes recorded at the Floor 4 vocal rig');
    await shot(page, '06-creator-studio-reopen.png');
    await page.reload();
    await page.waitForSelector('[data-daw-view="arrange"]');
    assert.deepEqual((await daw(page)).session.clips, savedSession.clips, 'a reload shows the same arrangement');
    await context.close();
  });

  await check('export a stereo WAV of the mix and play it back', async () => {
    const { page, context } = await open('learner_a', { width: 1280, height: 860 });
    await page.goto(`${SITE}/creator.html?project=${projectId}&view=mixer`);
    await page.waitForSelector('[data-daw-view="mixer"]');
    await page.click('[data-act="export"]');
    await page.waitForSelector('[data-export-audio]', { timeout: 60000 });
    const info = await page.evaluate(async () => {
      const a = document.querySelector('[data-export-audio]');
      const buf = await (await fetch(a.src)).arrayBuffer();
      const v = new DataView(buf);
      const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
      await a.play(); await new Promise((r) => setTimeout(r, 1500));
      return { riff: tag(0), wave: tag(8), channels: v.getUint16(22, true), rate: v.getUint32(24, true), bits: v.getUint16(34, true), bytes: buf.byteLength, playedTo: a.currentTime, duration: a.duration, paused: a.paused };
    });
    assert.deepEqual([info.riff, info.wave, info.channels, info.rate, info.bits], ['RIFF', 'WAVE', 2, 44100, 16]);
    assert.ok(info.duration > 10, `the mix lasts the arrangement (${info.duration} s)`);
    assert.ok(info.playedTo > 0.5 && !info.paused, `the exported WAV plays (${info.playedTo} s)`);
    masterId = psql(`select id from public.creator_studio_assets where project_id = '${projectId}' and kind = 'master' and status = 'ready' order by created_at desc limit 1`);
    assert.ok(masterId, 'the master is saved to the project archive');
    const stored = s.objects.get(`creator-studio-assets/${psql(`select storage_path from public.creator_studio_assets where id = '${masterId}'`)}`);
    const head = readWavHeader(stored.bytes.buffer.slice(stored.bytes.byteOffset, stored.bytes.byteOffset + stored.bytes.byteLength));
    assert.deepEqual([head.riff, head.channels, head.bits], ['RIFF', 2, 16]);
    await shot(page, '07-export-wav.png');
    await context.close();
  });

  await check('permissions: signed out, non-member and revoked member are refused from both entrances', async () => {
    assert.equal((await call('GET', `/v1/hq/studio/projects/${projectId}`)).status, 401);
    const stranger = await call('GET', `/v1/hq/studio/projects/${projectId}`, 'learner_b');
    assert.equal(stranger.status, 403); assert.equal(stranger.data.detail.reason, 'not_assigned');
    assert.equal((await call('GET', '/v1/hq/stations/f4-recording-room', 'learner_b')).status, 403);
    assert.equal((await call('POST', `/v1/hq/studio/projects/${projectId}/session`, 'learner_b', { base_version: 2, session: savedSession })).status, 403);
    const listed = await call('GET', '/v1/hq/studio/projects', 'learner_b');
    assert.ok(!listed.data.projects.some((p) => p.id === projectId), 'a non-member does not even see the project listed');
    await call('POST', `/v1/hq/admin/projects/${projectId}/members`, 'owner', { user_id: U.learner_b });
    assert.equal((await call('GET', `/v1/hq/studio/projects/${projectId}`, 'learner_b')).status, 200);
    await call('POST', `/v1/hq/admin/projects/${projectId}/members/${U.learner_b}/revoke`, 'owner', {});
    const revoked = await call('GET', `/v1/hq/studio/projects/${projectId}`, 'learner_b');
    assert.equal(revoked.status, 403); assert.equal(revoked.data.detail.reason, 'revoked');
    const { page, context } = await open('learner_b');
    await page.goto(`${SITE}/creator.html?project=${projectId}`);
    await page.waitForSelector('[data-daw-state="revoked"]');
    await page.goto(station('f4-recording-room'));
    await page.waitForSelector('[data-state="denied"][data-reason="revoked"]');
    await context.close();
    const stale = await call('POST', `/v1/hq/studio/projects/${projectId}/session`, 'learner_a', { base_version: 1, session: savedSession });
    assert.equal(stale.status, 409); assert.equal(stale.data.detail.state, 'stale_session', 'an editor on an old version never overwrites a newer save');
  });

  await check('private audio: takes and masters only through short-lived signed links for members', async () => {
    const takeId = psql(`select id from public.creator_studio_takes where project_id = '${projectId}' order by created_at limit 1`);
    const path = psql(`select storage_path from public.creator_studio_takes where id = '${takeId}'`);
    assert.equal((await fetch(`${s.supaUrl}/storage/v1/object/creator-studio-takes/${path}`)).status, 403, 'no direct read of the bucket');
    assert.equal((await fetch(`${s.supaUrl}/storage/v1/object/public/creator-studio-takes/${path}`)).status, 403, 'no public path');
    assert.equal((await call('POST', `/v1/hq/studio/projects/${projectId}/takes/${takeId}/play`, 'learner_b', {})).status, 403);
    assert.equal((await call('POST', `/v1/hq/studio/projects/${projectId}/assets/${masterId}/play`, 'learner_b', {})).status, 403);
    const ok = await call('POST', `/v1/hq/studio/projects/${projectId}/takes/${takeId}/play`, 'learner_a', {});
    assert.equal(ok.status, 200); assert.ok(ok.data.expires_in <= 300);
    assert.equal(psql(`select count(*) from public.control_audit where detail::text like '%' || '${path}' || '%'`), '0', 'storage paths never land in the audit ledger');
  });

  await check('listening seating: mix playback and a timestamped review note on the exported master', async () => {
    const { page, context } = await open('learner_a', { width: 1280, height: 860 });
    await page.goto(station('f4-listening-wall'));
    await page.waitForSelector('[data-daw-view="review"]');
    assert.equal(await page.getAttribute('.daw-tabs', 'data-locked-views'), 'review', 'the wall is playback only');
    assert.equal(await page.$$eval('[data-view]', (x) => x.map((b) => b.dataset.view).join(',')), 'review');
    await page.click('[data-act="loadreview"]');
    await page.waitForFunction(() => document.querySelector('[data-review-audio]').src.startsWith('http'));
    await page.evaluate(async () => { const a = document.querySelector('[data-review-audio]'); await a.play(); await new Promise((r) => setTimeout(r, 1200)); a.pause(); });
    await page.fill('[data-note-body]', 'Vocal sits well; bring the hats down in bar 3');
    await page.click('[data-act="addnote"]');
    await page.waitForSelector('[data-notes] li [data-seek]');
    const at = Number(psql(`select at_ms from public.creator_studio_review_notes where project_id = '${projectId}'`));
    assert.ok(at > 500, `the note is timestamped at the playback position (${at} ms)`);
    await shot(page, '08-listening-review.png');
    await context.close();
  });

  await check('archive, brand desk and gear locker open their views of the same project', async () => {
    const { page, context } = await open('learner_a', { width: 1280, height: 860 });
    await page.goto(station('f4-archive'));
    await page.waitForSelector('[data-daw-view="archive"]');
    assert.equal(await page.$$eval('[data-versions] li', (x) => x.length), 2, 'both saved versions');
    assert.equal(await page.$$eval('[data-masters] li', (x) => x.length), 1);
    await page.click('[data-open-version="1"]');
    await page.waitForFunction(() => /Opened version 1/.test(document.querySelector('[data-daw-status]').textContent));
    const v1 = (await daw(page)).session.clips.find((c) => c.name === 'Vocal take 1');
    assert.equal(v1.lengthSec, v1.sourceSec, 'version 1 has the take untrimmed: earlier versions reopen as they were');
    await shot(page, '09-archive.png');
    await page.goto(station('f4-brand-desk'));
    await page.waitForSelector('[data-daw-view="brand"]');
    await page.fill('[data-credits] [name="name0"]', 'Demo Artist');
    await page.click('[data-credits] button[type=submit]');
    await page.waitForFunction(() => /Credits saved/.test(document.querySelector('[data-daw-status]').textContent));
    assert.equal(psql(`select name||'|'||role from public.creator_studio_credits where project_id = '${projectId}'`), 'Demo Artist|artist');
    await page.goto(station('f4-gear-locker'));
    await page.waitForSelector('[data-daw-view="setup"]');
    assert.equal(await page.getAttribute('[data-feature="Recording"]', 'data-ok'), '1');
    assert.equal(await page.evaluate(() => window.__gum), 0, 'the setup view does not open the microphone by itself');
    await context.close();
  });

  await check('release consent: the master names its takes; release is refused until the recorder agrees to release each one', async () => {
    const sources = psql(`select array_to_string(source_take_ids, ',') from public.creator_studio_assets where id = '${masterId}'`).split(',').filter(Boolean).sort();
    const takes = psql(`select string_agg(id::text, ',' order by id) from public.creator_studio_takes where project_id = '${projectId}' and status = 'ready'`).split(',');
    assert.deepEqual(sources, takes, 'the exported master records both takes as its sources');
    const refused = await call('POST', `/v1/hq/studio/projects/${projectId}/release-requests`, 'learner_a', { master_asset_id: masterId, title: 'Night Shift' });
    assert.equal(refused.status, 409); assert.equal(refused.data.detail.state, 'release_consent_missing');
    assert.equal(refused.data.detail.blockers.length, 2);
    const { page, context } = await open('learner_a');
    await page.goto(`${SITE}/creator.html?project=${projectId}&view=record`);
    await page.waitForSelector('[data-daw-view="record"]');
    for (const id of takes) {
      const panel = `[data-release-panel="${id}"]`;
      assert.equal(await page.isHidden(panel), true);
      await page.click(`[data-release-ask="${id}"]`);
      assert.match(await page.textContent(`${panel} [data-release-statement]`), /released publicly through McCluster Music/);
      await page.click(`[data-release-give="${id}"]`);
      await page.waitForSelector(`[data-take="${id}"] [data-release-consent="given"]`);
    }
    await noSideScroll(page, 'release consent 390');
    await shot(page, '10a-release-consent.png');
    await context.close();
    assert.equal(psql(`select count(*) from public.creator_studio_take_release_consents where project_id = '${projectId}' and withdrawn_at is null and consent_version = 'hq-studio-release-v1'`), '2');
    assert.equal(psql(`select count(*) from public.control_audit where event = 'studio.release_consent.given'`), '2', 'each consent is audited');
  });

  await check('release: request, owner approval at Release Control, Music review publishes; the Release Wall and Music Tracks show it', async () => {
    const req = await call('POST', `/v1/hq/studio/projects/${projectId}/release-requests`, 'learner_a', { master_asset_id: masterId, title: 'Night Shift' });
    assert.equal(req.status, 200, JSON.stringify(req.data));
    assert.equal((await call('POST', `/v1/hq/studio/release-control/${req.data.request.id}/decide`, 'learner_a', { decision: 'approved' })).status, 403, 'only the house owner approves');
    const { page, context } = await open('owner', { width: 1280, height: 860 });
    await page.goto(station('f4-release-control'));
    await page.waitForSelector(`[data-release-request="${req.data.request.id}"] [data-decide="approved"]`);
    await page.click(`[data-release-request="${req.data.request.id}"] [data-decide="approved"]`);
    await page.waitForSelector(`[data-release-request="${req.data.request.id}"][data-status="approved"]`);
    await shot(page, '10-release-control.png');
    await context.close();
    assert.equal(psql(`select status from public.creator_studio_release_requests where id = '${req.data.request.id}'`), 'approved');
    assert.equal(psql("select count(*) from public.creator_tracks where status = 'published'"), '0', 'approval alone publishes nothing');
    /* STAGING STAND-IN for the existing Music review (public.music_operator_review), which is not part of this
       schema: the reviewer's publish writes the published creator_tracks row and links it to the request */
    const artist = randomish();
    psql(`insert into public.music_creator_profiles(m_uid, handle, artist_name) values ('${s.M.learner_a}', 'demo-artist-${artist}', 'Demo Artist');
          insert into public.creator_tracks(id, m_uid, title, artist, genre, status, published_at) values ('${req.data.request.id}', '${s.M.learner_a}', 'Night Shift', 'Demo Artist', 'hip-hop', 'published', now());
          update public.creator_studio_release_requests set status = 'published', creator_track_id = '${req.data.request.id}' where id = '${req.data.request.id}';`);
    const wall = await open(null);
    await wall.page.goto(station('f4-release-wall'));
    await wall.page.waitForSelector(`[data-release="${req.data.request.id}"]`);
    assert.equal(await wall.page.getAttribute('[data-listen-link]', 'href'), '../listen.html');
    await noSideScroll(wall.page, 'release wall');
    await shot(wall.page, '11-release-wall.png');
    await wall.page.goto(`${SITE}/listen.html`);
    await wall.page.waitForSelector(`[data-creator-track="${req.data.request.id}"]`, { timeout: 20000 });
    assert.match(await wall.page.textContent(`[data-creator-track="${req.data.request.id}"]`), /Night Shift/);
    assert.match(await wall.page.getAttribute(`[data-creator-track="${req.data.request.id}"] a`, 'href'), /^music-creator\.html\?handle=demo-artist-/);
    await shot(wall.page, '12-music-tracks.png');
    await wall.context.close();
  });

  await check('privacy: withdrawing a take in the DAW stops it, forgets it, keeps it out of playback and export', async () => {
    const take1 = psql(`select id from public.creator_studio_takes where project_id = '${projectId}' and label = 'Vocal take 1'`);
    const { page, context } = await open('learner_a', { width: 1280, height: 860 });
    const takePlays = [];
    page.on('request', (r) => { if (r.url().includes(`/takes/${take1}/play`)) takePlays.push(Date.now()); });
    await page.goto(`${SITE}/creator.html?project=${projectId}&view=record`);
    await page.waitForSelector('[data-daw-view="record"]');
    /* the site's one music player: the studio must pause it before it plays */
    await page.evaluate(() => { window.__musicPauses = 0; const real = window.MCC_MUSIC || {}; window.MCC_MUSIC = { ...real, pause() { window.__musicPauses += 1; } }; });
    await page.click('[data-act="play"]');
    await page.waitForFunction(() => window.MCC_STUDIO_DAW.engine.playing);
    assert.ok(await page.evaluate((id) => window.MCC_STUDIO_DAW.buffers.has(`take:${id}`), take1), 'take 1 is decoded while it is ready');
    assert.ok(await page.evaluate(() => window.__musicPauses) >= 1, 'the shared music player is paused when the studio plays');
    /* the withdrawal control is in the DAW; its confirmation honours hidden and can be cancelled */
    const ask = `[data-withdraw-ask="${take1}"]`, panel = `[data-withdraw-panel="${take1}"]`;
    assert.equal(await page.isHidden(panel), true, 'the confirmation starts hidden');
    await page.click(ask);
    assert.equal(await page.isVisible(panel), true);
    await page.click(`[data-withdraw-cancel="${take1}"]`);
    assert.equal(await page.isHidden(panel), true, 'Keep it hides the confirmation again');
    assert.equal(psql(`select status from public.creator_studio_takes where id = '${take1}'`), 'ready');
    await page.click(ask);
    await page.fill(`${panel} [data-withdraw-reason]`, 'changed my mind');
    const playsBefore = takePlays.length;
    await page.click(`[data-withdraw="${take1}"]`);
    await page.waitForFunction(() => /Consent withdrawn/.test(document.querySelector('[data-daw-status]').textContent));
    const after = await page.evaluate((id) => { const d = window.MCC_STUDIO_DAW; return { playing: d.engine.playing, cached: d.buffers.has(`take:${id}`) }; }, take1);
    assert.deepEqual(after, { playing: false, cached: false }, 'playback stopped and the decoded take is gone');
    assert.equal(psql(`select status from public.creator_studio_takes where id = '${take1}'`), 'withdrawn');
    assert.equal(psql(`select count(*) from public.control_audit where event = 'hq.studio.take_withdrawn' and resource_id = '${take1}'`), '1', 'the withdrawal is audited');
    assert.equal(await page.isVisible(`[data-take="${take1}"][data-status="withdrawn"]`), true, 'the recorder sees it as withdrawn');
    /* Play again: the server is asked first, the withdrawn take is never fetched or heard again */
    await page.click('[data-act="play"]');
    await page.waitForFunction(() => window.MCC_STUDIO_DAW.engine.playing);
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate((id) => window.MCC_STUDIO_DAW.buffers.has(`take:${id}`), take1), false, 'Play does not bring the take back');
    assert.equal(takePlays.length, playsBefore, 'no playback link is requested for the withdrawn take');
    await page.click('[data-act="stop"]');
    await page.click('[data-view="arrange"]');
    const clip = (await daw(page)).session.clips.find((c) => c.source.takeId === take1);
    assert.ok(await page.$(`[data-clip="${clip.id}"][data-silent]`), 'its clip shows as silent');
    /* export: the master never contains the withdrawn take */
    await page.click('[data-view="mixer"]');
    await page.click('[data-act="export"]');
    await page.waitForSelector('[data-export-audio]', { timeout: 60000 });
    const exp = await page.evaluate(() => [...(window.MCC_STUDIO_DAW.state.exportTakes || [])]);
    assert.ok(!exp.includes(take1), 'the export was rendered without the withdrawn take');
    /* the earlier master contained it: no new release of that master is accepted */
    const again = await call('POST', `/v1/hq/studio/projects/${projectId}/release-requests`, 'learner_a', { master_asset_id: masterId, title: 'Night Shift (again)' });
    assert.equal(again.status, 409); assert.ok(again.data.detail.blockers.some((x) => x.take_id === take1 && x.reason === 'take_withdrawn'));
    assert.equal(takePlays.length, playsBefore, 'export did not fetch it either');
    await shot(page, '13-withdrawn-take-silent.png');
    await context.close();
  });

  await check('privacy: losing access disposes the open DAW; Play and reload never redraw the private project', async () => {
    assert.equal((await call('POST', `/v1/hq/admin/projects/${projectId}/members`, 'owner', { user_id: U.learner_c })).status, 200);
    const { page, context } = await open('learner_c', { width: 1280, height: 860 });
    await page.goto(`${SITE}/creator.html?project=${projectId}&view=mixer`);
    await page.waitForSelector('[data-daw-view="mixer"]');
    await page.click('[data-act="play"]');
    await page.waitForFunction(() => window.MCC_STUDIO_DAW.engine.playing);
    assert.ok(await page.evaluate(() => window.MCC_STUDIO_DAW.buffers.size) > 0, 'a member hears the project');
    assert.equal((await call('POST', `/v1/hq/admin/projects/${projectId}/members/${U.learner_c}/revoke`, 'owner', {})).status, 200);
    await page.click('[data-act="stop"]');
    await page.click('[data-act="play"]');
    await page.waitForSelector('[data-daw-state="revoked"]');
    const gone = await page.evaluate(() => { const d = window.MCC_STUDIO_DAW; return { playing: d.engine.playing, buffers: d.buffers.size, data: d.state.data, title: !!document.querySelector('[data-daw-project]'), play: !!document.querySelector('[data-act="play"]'), audio: document.querySelectorAll('.daw audio[src]').length }; });
    assert.deepEqual(gone, { playing: false, buffers: 0, data: null, title: false, play: false, audio: 0 }, 'the revoked view replaces the project; nothing private is kept');
    assert.equal(await page.evaluate(() => window.MCC_STUDIO_DAW.reload()), false, 'reload is refused');
    await page.waitForSelector('[data-daw-state="revoked"]');
    assert.equal(await page.$('[data-daw-project]'), null, 'reload does not redraw the private title');
    await shot(page, '14-revoked-disposed.png');
    await context.close();
  });

  await check('no page errors in the DAW and HQ pages', async () => {
    const relevant = pageErrors.filter((e) => !/listen|music|analytics|now-playing|gated|tabbar/i.test(e));
    assert.deepEqual(relevant, []);
  });
} finally {
  writeFileSync(join(OUT, 'creator-daw-e2e-results.json'), JSON.stringify({
    at: new Date().toISOString(), commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(),
    passed: results.filter((r) => r.ok).length, total: results.length, results, page_errors: pageErrors, project_id: projectId,
  }, null, 2));
  await browser.close();
  await s.close();
}
function randomish() { return Math.random().toString(36).slice(2, 8); }
console.log(`\ncreator daw e2e: ${results.filter((r) => r.ok).length}/${results.length}`);
