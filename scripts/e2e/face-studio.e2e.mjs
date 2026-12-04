#!/usr/bin/env node
/* FACE CAPTURE STUDIO in a real browser (Chromium with its fake camera).

     node scripts/e2e/face-studio.e2e.mjs [outDir]

   1. Denied roles: signed out and signed in as someone else see only the gate; no studio markup, no camera.
   2. The real tracker: MediaPipe tasks-vision and the real face_landmarker.task (checksum verified) load and run on
      every camera frame. Chromium's fake camera shows a test pattern, not a face, so this proves loading and
      inference, not tracking quality.
   3. The whole flow with a scripted tracker (known expression weights): neutral, expression range and the Floor 6
      phone call with its cues and auto-stop, review, reload recovery, saving to a folder (a stand-in for the browser's
      folder picker), the download fallback, the two-tap neutral retake, and withdraw-and-clear.
   4. 390 px wide: no sideways scroll.

   Offline runs: FACE_STUDIO_TASKS_VISION=<node_modules/@mediapipe/tasks-vision dir> serves the library locally and
   FACE_STUDIO_MODEL=<face_landmarker.task> serves the model locally (the page still checks its SHA-256). Without
   them the browser fetches both from jsDelivr and Google, exactly as the published page does. */
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = process.argv[2] || join(ROOT, 'e2e-out/face-studio');
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([.][.][/\\])+/, '');
  try { const body = await readFile(join(ROOT, path)); res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
await mkdir(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const STUB_VISION = `
export const FilesetResolver = { forVisionTasks: async () => ({}) };
export const FaceLandmarker = { createFromOptions: async () => ({
  detectForVideo() {
    const jaw = typeof window.__stubJaw === 'number' ? window.__stubJaw : 0.14;
    if (window.__stubNoFace) return { faceBlendshapes: [], facialTransformationMatrixes: [] };
    return { faceBlendshapes: [{ categories: [{ categoryName: '_neutral', score: 0.5 }, { categoryName: 'jawOpen', score: jaw },
      { categoryName: 'eyeBlinkLeft', score: 0.05 }, { categoryName: 'mouthSmileLeft', score: jaw / 2 }] }],
      facialTransformationMatrixes: [{ rows: 4, columns: 4, data: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,-40,1] }] };
  },
  close() {}
}) };`;

/* an in-memory stand-in for the browser's folder picker, so "Save to a folder" can be checked headless */
function folderPickerStub() {
  const files = {};
  window.__savedFiles = files;
  const dir = (prefix) => ({
    getDirectoryHandle: async (name) => dir(prefix + name + '/'),
    getFileHandle: async (name) => ({ createWritable: async () => {
      let data = null;
      return { write: async (d) => { data = d; }, close: async () => { files[prefix + name] = data instanceof Blob ? { blob: data.size, type: data.type } : String(data); } };
    } })
  });
  window.showDirectoryPicker = async () => dir('');
}

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

async function context({ role = 'owner', vision = 'stub', viewport = { width: 1280, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true, permissions: ['camera'] });
  await ctx.addInitScript((signedIn) => {
    if (!signedIn) return;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const sub = '11111111-1111-4111-8111-111111111111';
    localStorage.setItem('mccdb_session', JSON.stringify({ access_token: 'x.' + btoa(JSON.stringify({ exp, sub, email: 'owner@test' })).replace(/=+$/, '') + '.y', refresh_token: 'r', expires_at: exp, user: { id: sub, email: 'owner@test' } }));
  }, role !== 'signed-out');
  await ctx.addInitScript(folderPickerStub);
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === BASE) return route.continue();
    if (url.host === 'api.mccluster.org') {
      if (url.pathname === '/v1/status') return role === 'owner' ? json(route, { ok: true, operator: { email: 'owner@test' } }) : json(route, { error: 'Forbidden' }, 403);
      return json(route, { ok: true });
    }
    if (url.host === 'zmnhbrjyhxzhkxmhkexs.supabase.co') {
      if (url.pathname === '/auth/v1/user') return json(route, { id: '11111111-1111-4111-8111-111111111111', email: 'owner@test' });
      return json(route, []);
    }
    if (url.host === 'cdn.jsdelivr.net' && url.pathname.includes('@mediapipe/tasks-vision@')) {
      if (vision === 'stub' && url.pathname.endsWith('/vision_bundle.mjs')) return route.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: STUB_VISION });
      if (process.env.FACE_STUDIO_TASKS_VISION) {
        const rel = url.pathname.split(/@mediapipe\/tasks-vision@[^/]+\//)[1];
        const body = await readFile(join(process.env.FACE_STUDIO_TASKS_VISION, rel));
        return route.fulfill({ status: 200, contentType: TYPES[extname(rel)] || 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body });
      }
      return route.continue();
    }
    if (url.host === 'storage.googleapis.com' && url.pathname.endsWith('/face_landmarker.task')) {
      if (process.env.FACE_STUDIO_MODEL) return route.fulfill({ status: 200, contentType: 'application/octet-stream', headers: { 'access-control-allow-origin': '*' }, body: await readFile(process.env.FACE_STUDIO_MODEL) });
      return route.continue();
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, errors };
}

const S = (page, expr) => page.evaluate(expr);
const statusText = (page) => page.locator('#fsStatus').textContent();
async function open(page) {
  await page.goto(BASE + '/face-studio.html');
  await page.waitForSelector('#fsConsent', { timeout: 15000 });
  await page.waitForFunction(() => window.__faceStudio);
}
async function startCamera(page) {
  await page.check('#fsConsent');
  await page.click('#fsEnable');
  await page.waitForFunction(() => window.__faceStudio.state.stream && window.__faceStudio.state.tracker, null, { timeout: 60000 });
}
/* a take: countdown (3 s) then record for ms, then Stop (or let it auto-stop when ms is null) */
async function take(page, kind, ms) {
  await page.click(`[data-take="${kind}"] [data-record]`);
  await page.waitForFunction(() => window.__faceStudio.state.current && window.__faceStudio.state.current.phase === 'recording', null, { timeout: 8000 });
  if (ms != null) { await sleep(ms); await page.click('#fsStop'); }
  await page.waitForFunction((k) => !window.__faceStudio.state.current && window.__faceStudio.state.takes[k], kind, { timeout: 20000 });
}

try {
  /* 1. denied roles */
  for (const role of ['signed-out', 'member']) {
    const { ctx, page } = await context({ role });
    await page.goto(BASE + '/face-studio.html');
    await page.waitForFunction(() => document.documentElement.dataset.ownerAccess === 'closed', null, { timeout: 15000 });
    const msg = await page.locator('[data-owner-msg]').textContent();
    const leaked = await page.locator('#fsConsent').count();
    const camera = await S(page, () => !!window.__faceStudio);
    check(`${role}: only the gate, no studio`, !leaked && !camera, msg.trim());
    await ctx.close();
  }

  /* 2. the real tracker on real frames */
  {
    const { ctx, page, errors } = await context({ vision: 'real' });
    await open(page);
    await startCamera(page);
    const tracker = await page.locator('#fsTracker').textContent();
    check('real MediaPipe tracker and checksum-verified model load', /ready/.test(tracker), tracker.trim());
    await page.evaluate(() => { window.__frames = 0; const t = window.__faceStudio.state.tracker; const d = t.detect.bind(t); t.detect = (v, n) => { window.__frames++; return d(v, n); }; });
    await sleep(1500);
    const frames = await S(page, () => window.__frames);
    check('the tracker runs on every camera frame', frames > 10, `${frames} frames in 1.5 s`);
    const face = await page.locator('#fsFace').textContent();
    check('the fake camera (a test pattern) reads as no face, honestly', /No face/.test(face), face);
    await take(page, 'neutral', 3600);
    const c = await S(page, () => window.__faceStudio.state.takes.neutral.curves);
    check('a real take is resampled to 30 fps curves', c && c.fps === 30 && c.frames >= 100 && c.coverage === 0, c ? `${c.frames} frames, coverage ${c.coverage}` : 'no curves');
    check('no page errors (real tracker)', !errors.length, errors.join(' | '));
    await ctx.close();
  }

  /* 3. the whole flow */
  {
    const { ctx, page, errors } = await context();
    await open(page);
    check('camera stays off until permission', await page.locator('#fsEnable').isDisabled());
    check('range and call wait for the neutral', await page.locator('[data-take="call"] [data-record]').isDisabled());
    await startCamera(page);
    await page.waitForFunction(() => document.getElementById('fsFace').textContent === 'Face tracked');
    check('live tracking shows the face and the meters', true);
    const tracks = await S(page, () => window.__faceStudio.state.stream.getTracks().map((t) => t.kind));
    check('camera only, no microphone track', tracks.length && tracks.every((k) => k === 'video'), tracks.join(','));

    await page.evaluate(() => { window.__stubJaw = 0.14; });
    await page.click('[data-take="neutral"] [data-record]');
    await sleep(800);
    const countdown = await page.locator('#fsCue').textContent();
    check('a 3-second countdown before recording', /Neutral in [1-3]/.test(countdown), countdown);
    await page.waitForFunction(() => window.__faceStudio.state.current?.phase === 'recording', null, { timeout: 6000 });
    await sleep(1000); await page.click('#fsStop');
    await page.waitForFunction(() => !window.__faceStudio.state.current);
    check('a take shorter than the minimum is refused', /too short/.test(await statusText(page)), await statusText(page));

    await take(page, 'neutral', 3600);
    await page.evaluate(() => { window.__stubJaw = 0.6; });
    await take(page, 'range', 4600);
    await page.evaluate(() => { window.__stubJaw = 0.87; });
    await page.fill('#fsCallLength', '5');
    await page.click('[data-take="call"] [data-record]');
    await page.waitForFunction(() => window.__faceStudio.state.current?.phase === 'recording', null, { timeout: 6000 });
    const cues = new Set();
    const t0 = Date.now();
    while (Date.now() - t0 < 6500) { cues.add((await page.locator('#fsCue').textContent()).split('.')[0]); if (await S(page, () => !window.__faceStudio.state.current)) break; await sleep(150); }
    await page.waitForFunction(() => !window.__faceStudio.state.current && window.__faceStudio.state.takes.call, null, { timeout: 8000 });
    check('the phone call shows answer, listen and react cues', ['Answer', 'Listen', 'React'].every((c) => cues.has(c)), [...cues].join(' / '));
    const callMs = await S(page, () => window.__faceStudio.state.takes.call.durationMs);
    check('the phone call stops itself at the chosen length', callMs > 4800 && callMs < 5600, `${Math.round(callMs)} ms`);
    const states = await page.locator('[data-take] [data-state]').allTextContents();
    check('each take shows its length and tracking', states.every((s) => /face tracked in 100%/.test(s)), states.join(' | '));

    await page.selectOption('#fsChoice', 'call');
    const summary = await page.locator('#fsSummary').textContent();
    check('review shows the call calibrated against the neutral', /against your neutral/.test(summary) && /Jaw open 73%/.test(summary), summary);
    const playable = await page.evaluate(() => new Promise((r) => { const v = document.getElementById('fsReview'); if (v.readyState >= 1) r(true); v.onloadedmetadata = () => r(true); v.onerror = () => r(false); setTimeout(() => r(v.readyState >= 1), 4000); }));
    check('the recorded take plays back', playable);

    await page.click('#fsSaveFolder');
    await page.waitForFunction(() => /Saved \d+ files/.test(document.getElementById('fsStatus').textContent), null, { timeout: 10000 });
    const saved = await S(page, () => window.__savedFiles);
    const names = Object.keys(saved).map((k) => k.split('/').pop()).sort();
    const want = ['NEXT-STEPS.txt', 'call.arkit.csv', 'call.calibrated.curves.json', 'call.curves.json', 'call.webm', 'neutral.curves.json', 'neutral.webm',
      'range.arkit.csv', 'range.calibrated.curves.json', 'range.curves.json', 'range.webm', 'session.json'];
    check('save to a folder writes the whole session into one new folder', JSON.stringify(names) === JSON.stringify(want) && Object.keys(saved).every((k) => /^face-capture-\d{8}-\d{6}\//.test(k)), names.join(', '));
    const csvKey = Object.keys(saved).find((k) => k.endsWith('call.arkit.csv'));
    const csv = saved[csvKey].split('\n');
    check('the Unreal CSV carries calibrated ARKit curves', /^Time,EyeBlinkLeft,JawOpen,MouthSmileLeft,HeadYaw,HeadPitch,HeadRoll,Detected$/.test(csv[0]) && csv[5].split(',')[2] === '0.73', csv[0] + ' | ' + csv[5]);
    const cal = JSON.parse(saved[Object.keys(saved).find((k) => k.endsWith('call.calibrated.curves.json'))]);
    check('calibrated curves keep the schema the Blender build reads', cal.schema === 'mccluster-face-curves/1' && cal.fps === 30 && cal.blendshapes.jawOpen.length === cal.frames);
    const videoEntry = saved[Object.keys(saved).find((k) => k.endsWith('call.webm'))];
    check('the video file is written', videoEntry && videoEntry.blob > 1000, JSON.stringify(videoEntry));

    const downloads = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await page.click('#fsSaveFiles');
    await page.waitForFunction(() => /Downloaded \d+ files/.test(document.getElementById('fsStatus').textContent), null, { timeout: 15000 });
    await sleep(500);
    check('download fallback gives every file', downloads.length === want.length, downloads.sort().join(', '));

    await page.screenshot({ path: join(OUT, 'studio-1280.png'), fullPage: true });

    await page.reload();
    await page.waitForFunction(() => window.__faceStudio && Object.keys(window.__faceStudio.state.takes).length === 3, null, { timeout: 15000 });
    check('after a reload the three takes come back from this browser', /Restored 3 takes/.test(await statusText(page)), await statusText(page));
    check('the camera stays off after a reload until permission is given again', !(await S(page, () => !!window.__faceStudio.state.stream)) && !(await page.locator('#fsConsent').isChecked()));

    await startCamera(page);
    await page.click('[data-take="neutral"] [data-record]');
    const armed = await page.locator('[data-take="neutral"] [data-record]').textContent();
    check('retaking the neutral asks for a second tap first', /Tap again: retake and clear 2 takes/.test(armed) && !(await S(page, () => !!window.__faceStudio.state.current)), armed);
    await page.evaluate(() => { window.__stubJaw = 0.2; });
    await take(page, 'neutral', 3600);
    const kinds = await S(page, () => Object.keys(window.__faceStudio.state.takes));
    check('a new neutral clears the takes it calibrated', JSON.stringify(kinds) === '["neutral"]', kinds.join(','));

    await page.click('#fsWithdraw');
    await page.waitForFunction(() => /Camera stopped/.test(document.getElementById('fsStatus').textContent), null, { timeout: 5000 });
    const after = await S(page, () => ({ stream: !!window.__faceStudio.state.stream, takes: Object.keys(window.__faceStudio.state.takes).length }));
    check('withdraw stops the camera and clears the takes', !after.stream && !after.takes && /Camera stopped/.test(await statusText(page)));
    await page.reload();
    await page.waitForFunction(() => window.__faceStudio);
    await sleep(800);
    check('withdraw also cleared this browser\'s copy', (await S(page, () => Object.keys(window.__faceStudio.state.takes).length)) === 0);
    check('no page errors (flow)', !errors.length, errors.join(' | '));
    await ctx.close();
  }

  /* 4. phone width */
  {
    const { ctx, page } = await context({ viewport: { width: 390, height: 844 } });
    await open(page);
    await startCamera(page);
    const w = await S(page, () => ({ s: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    check('390 px: no sideways scroll', w.s === w.c, `${w.s} vs ${w.c}`);
    await page.screenshot({ path: join(OUT, 'studio-390.png'), fullPage: true });
    await ctx.close();
  }
} catch (e) {
  check('run', false, e.stack || String(e));
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
