/* FACE CAPTURE STUDIO (face-studio.html, owner 2026-11-29). Holds the curve maths to face_curves.py's schema, the
   calibration to the Prime proof's neutral subtraction, the exports to what the Blender and Unreal tools read, and the
   page to the owner gate, camera-only capture, no upload, and mobile-first CSS. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resample, calibrate, baselineOf, arkitCsv, sessionFiles, poseFromMatrix, sampleFromResult, callBeats, beatAt,
  clampLength, TAKES, ARKIT, SCHEMA, sessionFolderName } from '../../js/face-studio/curves.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1];

/* samples at ~30 fps with a little jitter; value(t) gives jawOpen */
function samples(ms, value, { gapFrom = Infinity, gapTo = -1 } = {}) {
  const out = [];
  for (let t = 0; t <= ms; t += 33.4) {
    const tj = t + ((t / 33.4) % 2 ? 3 : -3);
    const lost = tj >= gapFrom && tj <= gapTo;
    out.push({ t: Math.max(0, tj), bs: lost ? null : { jawOpen: value(tj), eyeBlinkLeft: 0.05, _ignored: 0 }, m: lost ? null : ID });
  }
  return out;
}

test('resample: constant rate in face_curves.py\'s shape, nearest sample, gaps held and marked', () => {
  const c = resample(samples(4000, (t) => (t < 2000 ? 0.1 : 0.6), { gapFrom: 3000, gapTo: 3500 }), { durationMs: 4000, source: 'call.webm', model: 'face_landmarker.task' });
  assert.equal(c.schema, SCHEMA);
  assert.equal(c.fps, 30);
  assert.equal(c.frames, 120);
  for (const key of ['source', 'model', 'fps', 'frames', 'detected_frames', 'coverage', 'blendshapes', 'head', 'detected', 'smooth']) assert.ok(key in c, key);
  assert.deepEqual(Object.keys(c.head), ['yaw', 'pitch', 'roll', 'x', 'y', 'z']);
  assert.equal(c.blendshapes.jawOpen.length, 120);
  assert.equal(c.blendshapes.jawOpen[10], 0.1);
  assert.equal(c.blendshapes.jawOpen[80], 0.6);
  assert.equal(c.detected[95], 0, 'lost face is marked');
  assert.equal(c.blendshapes.jawOpen[95], 0.6, 'and holds the last tracked value');
  assert.ok(c.coverage > 0.8 && c.coverage < 0.9, String(c.coverage));
  assert.equal(c.head.z[0], -40);
  assert.deepEqual(Object.keys(c.blendshapes), ['eyeBlinkLeft', 'jawOpen', '_ignored'].filter((k) => k !== '_ignored').concat(['_ignored']),
    'ARKit order first, anything else after');
});

test('sampleFromResult keeps only scores and the matrix, and drops _neutral', () => {
  const s = sampleFromResult(12, { faceBlendshapes: [{ categories: [{ categoryName: '_neutral', score: 0.9 }, { categoryName: 'jawOpen', score: 0.4 }] }],
    faceLandmarks: [[{ x: 1, y: 2, z: 3 }]], facialTransformationMatrixes: [{ rows: 4, columns: 4, data: Float32Array.from(ID) }] });
  assert.deepEqual(s, { t: 12, bs: { jawOpen: 0.4 }, m: ID });
  assert.equal(JSON.stringify(s).includes('"x"'), false, 'no landmarks are kept');
  assert.deepEqual(sampleFromResult(5, { faceBlendshapes: [] }), { t: 5, bs: null, m: null });
});

test('poseFromMatrix reads MediaPipe\'s column-major matrix: identity is level, a yaw rotation reads as yaw', () => {
  assert.deepEqual(Object.values(poseFromMatrix(ID)).map((v) => Math.round(v * 1000) / 1000 + 0), [0, 0, 0, 0, 0, -40]);
  const a = 20 * Math.PI / 180;
  // rotation about Y by +20 degrees, column-major
  const ry = [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
  assert.equal(Math.round(poseFromMatrix(ry).yaw), 20);
  assert.equal(poseFromMatrix(null), null);
});

test('calibrate subtracts the neutral median, clamps 0..1 and makes head pose relative to the neutral', () => {
  const neutral = resample(samples(4000, () => 0.14), { durationMs: 4000, source: 'neutral.webm' });
  const call = resample(samples(6000, () => 0.87), { durationMs: 6000, source: 'call.webm' });
  const cal = calibrate(neutral, call);
  assert.equal(cal.blendshapes.jawOpen[30], 0.73, 'same answer the Prime proof\'s calibrate.py test expects');
  assert.equal(cal.blendshapes.eyeBlinkLeft[30], 0);
  assert.equal(cal.head.z[30], 0);
  assert.equal(cal.calibration.head_pose_reference, 'neutral-take-median');
  assert.equal(cal.schema, SCHEMA, 'still readable by blender_table_read.py');
  assert.equal(cal.frames, call.frames);
});

test('calibration refuses a neutral or a take that did not track', () => {
  const bad = resample(samples(4000, () => 0.1, { gapFrom: 0, gapTo: 3000 }), { durationMs: 4000 });
  assert.throws(() => baselineOf(bad), /neutral take did not track/);
  const good = resample(samples(4000, () => 0.1), { durationMs: 4000 });
  assert.throws(() => calibrate(good, bad), /lost the face/);
  assert.throws(() => calibrate(good, { ...good, fps: 24 }), /frame rates/);
});

test('ARKit CSV: Time, PascalCase ARKit names in ARKit order, head angles, one row per frame', () => {
  const c = resample(samples(2000, () => 0.5), { durationMs: 2000 });
  const lines = arkitCsv(c).trim().split('\n');
  assert.equal(lines[0], 'Time,EyeBlinkLeft,JawOpen,HeadYaw,HeadPitch,HeadRoll,Detected');
  assert.equal(lines.length, 1 + c.frames);
  assert.equal(lines[2], '0.0333,0.05,0.5,0,0,0,1');
  assert.equal(ARKIT.length, 52);
});

test('the Unreal import script reads the same header the CSV writes', () => {
  const py = read('tools/face-studio/unreal_import_face_take.py');
  assert.match(py, /rows\[0\]\[0\] != "Time"/);
  assert.match(py, /name == "Detected"/);
  assert.match(py, /does_asset_exist\(target\)/, 'never overwrites an asset');
  assert.match(py, /add_float_curve_keys/);
});

test('session files: videos, raw and calibrated curves, the Unreal CSV, a manifest and next steps', () => {
  const neutral = resample(samples(4000, () => 0.14), { durationMs: 4000, source: 'neutral.webm' });
  const call = resample(samples(8000, () => 0.6), { durationMs: 8000, source: 'call.webm' });
  const blob = { size: 10 };
  const files = sessionFiles({ neutral: { blob, mime: 'video/webm', durationMs: 4000, curves: neutral },
    call: { blob, mime: 'video/mp4', durationMs: 8000, curves: call } }, { createdAt: '2026-11-29T00:00:00Z', model: { sha256: 'x' } });
  const names = files.map((f) => f.name);
  assert.deepEqual(names, ['neutral.webm', 'neutral.curves.json', 'call.mp4', 'call.curves.json', 'call.calibrated.curves.json', 'call.arkit.csv', 'session.json', 'NEXT-STEPS.txt']);
  const manifest = JSON.parse(files.find((f) => f.name === 'session.json').data);
  assert.equal(manifest.schema, 'mccluster-face-session/1');
  assert.match(manifest.use, /animation only/);
  assert.match(manifest.storage, /nothing was uploaded/);
  assert.equal(manifest.takes.call.frames, 240);
  assert.deepEqual(manifest.files, names);
  const steps = files.find((f) => f.name === 'NEXT-STEPS.txt').data;
  assert.match(steps, /unreal_import_face_take\.py/);
  assert.match(steps, /blender_table_read\.py/);
  // a take the browser could not track still saves its video, with a note for Prime
  const untracked = sessionFiles({ neutral: { blob, mime: 'video/webm', durationMs: 4000, curves: null } }).map((f) => f.name);
  assert.deepEqual(untracked, ['neutral.webm', 'session.json', 'NEXT-STEPS.txt']);
  assert.match(sessionFolderName(new Date(2026, 10, 29, 21, 5, 9)), /^face-capture-20261129-210509$/);
});

test('the phone call is 5 to 10 s, with answer, listen and react cues that stretch with its length', () => {
  assert.equal(TAKES.call.minMs, 5000); assert.equal(TAKES.call.maxMs, 10000);
  assert.equal(clampLength(3000, TAKES.call), 5000); assert.equal(clampLength(15000, TAKES.call), 10000);
  const b = callBeats(10000);
  assert.deepEqual(b.map((x) => x.cue.split('.')[0]), ['Ring', 'Answer', 'Listen', 'React', 'Hold it']);
  assert.equal(beatAt(b, 7000).cue, 'React.');
  assert.ok(callBeats(5000)[3].atMs < b[3].atMs);
  assert.equal(TAKES.range.needs, 'neutral'); assert.equal(TAKES.call.needs, 'neutral');
});

test('the page is owner-gated: nothing but the gate until the server says yes', () => {
  const page = read('face-studio.html');
  assert.match(page, /data-owner-gate data-owner-template="fsTpl" data-owner-load="js\/face-studio\/app\.mjs"/);
  assert.match(page, /<script type="module" src="js\/owner-only\.mjs\?v=__STAMP__"><\/script>/);
  assert.match(page, /<meta name="robots" content="noindex, nofollow">/);
  const outside = page.replace(/<template id="fsTpl">[\s\S]*<\/template>/, '');
  assert.equal(/face-studio\/app\.mjs"><\/script>/.test(outside), false, 'the app is never loaded outside the gate');
  assert.equal(/fsConsent/.test(outside), false, 'no studio markup outside the template');
  assert.match(page, /js\/tabbar\.js/, 'the shared bottom bar');
  const nav = read('js/site-navigation.js');
  assert.match(nav, /label:'Face Capture Studio', group:'Create', href:page\('face-studio\.html'\)/);
  const record = JSON.parse(read('data/seo/domain-architecture.json'));
  assert.ok(record.url_ownership.platform.includes('/face-studio.html'));
});

test('camera only, no upload, no AI service: footage never leaves the page', () => {
  const dir = join(ROOT, 'js/face-studio');
  const src = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  assert.match(src, /audio: false/);
  assert.equal(/audio:\s*true|getDisplayMedia/.test(src), false);
  assert.equal(/method:\s*['"](POST|PUT|PATCH)/i.test(src), false, 'no upload request');
  assert.equal(/XMLHttpRequest|sendBeacon|WebSocket|RTCPeerConnection|api\.mccluster\.org|supabase|fal\.ai|openai|anthropic/i.test(src), false);
  // the only network reads are the pinned library and the model, which is checksum-verified
  const fetches = [...src.matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1].trim());
  assert.deepEqual(fetches, ['MODEL_URL']);
  const tracker = read('js/face-studio/tracker.mjs');
  assert.match(tracker, /tasks-vision@\$\{TASKS_VISION_VERSION\}/);
  assert.match(tracker, /TASKS_VISION_VERSION = '1\.2\.3'/);
  assert.match(tracker, /MODEL_SHA256 = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'/, 'the same model file the Prime tools use');
});

test('mobile first: min-width queries only, no bare 1fr, 16px controls, zoom allowed', () => {
  const css = read('css/face-studio.css'), page = read('face-studio.html');
  assert.equal(/max-width\s*:\s*\d+px\)/.test(css.replace(/max-width:\d+px;|max-width:\s*\d+px;/g, '')), false);
  assert.equal(/@media[^{]*max-width/.test(css), false);
  assert.equal(/(^|[\s(,])1fr/.test(css.replace(/minmax\(0,\s*[\d.]+fr\)/g, '')), false);
  assert.match(css, /max\(16px,1rem\)/);
  assert.equal(/user-scalable=no|maximum-scale=1/.test(page), false);
});

test('a slow camera (15 fps) still tracks every 30 fps frame, interpolated between samples', () => {
  const slow = [];
  for (let t = 0; t <= 3000; t += 66.7) slow.push({ t, bs: { jawOpen: t / 3000 }, m: ID });
  const c = resample(slow, { durationMs: 3000 });
  assert.equal(c.coverage, 1);
  assert.ok(Math.abs(c.blendshapes.jawOpen[45] - 0.5) < 0.01, String(c.blendshapes.jawOpen[45]));
});
