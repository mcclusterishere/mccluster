/* FACE CAPTURE STUDIO: the maths and the files, with no browser in it (Node tests import this module as is).

   A take is tracked live, frame by frame, in the performer's own browser. Each tracked frame is a sample
   { t: ms since the take started, bs: { blendshapeName: 0..1 } | null, m: 16 numbers (the facial transformation
   matrix, column-major as MediaPipe's tasks-vision returns it) | null }. bs null means no face was found that frame.

   From those samples this module makes:
   - curves at a constant frame rate in the repo's own schema, `mccluster-face-curves/1`, exactly the shape that
     tools/table-read/prime/face_curves.py writes, so tools/table-read/prime/blender_table_read.py takes them unchanged;
   - the same curves calibrated against the neutral take (the neutral median is subtracted, as the Prime proof's
     calibrate.py did, and head pose is made relative to the neutral's median pose);
   - an ARKit curve CSV for Unreal (tools/face-studio/unreal_import_face_take.py turns it into an AnimSequence).

   Nothing here identifies anyone: no landmarks, no face geometry and no embeddings are kept, only expression weights
   and head angles, which are animation data. */

export const SCHEMA = 'mccluster-face-curves/1';
export const SESSION_SCHEMA = 'mccluster-face-session/1';
export const DEFAULT_FPS = 30;
export const MAX_TAKE_MS = 20000;

/* Apple ARKit's 52 blendshapes in ARKit's own order. MediaPipe's Face Landmarker names 51 of them the same way (all but
   tongueOut) plus a "_neutral" score this module drops. Unreal's ARKit pipeline (Live Link Face, MetaHuman's
   mh_arkit_mapping_pose) uses the same names with the first letter capitalised. */
export const ARKIT = Object.freeze([
  'eyeBlinkLeft', 'eyeLookDownLeft', 'eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookUpLeft', 'eyeSquintLeft', 'eyeWideLeft',
  'eyeBlinkRight', 'eyeLookDownRight', 'eyeLookInRight', 'eyeLookOutRight', 'eyeLookUpRight', 'eyeSquintRight', 'eyeWideRight',
  'jawForward', 'jawLeft', 'jawRight', 'jawOpen', 'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight',
  'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthDimpleLeft', 'mouthDimpleRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper',
  'mouthPressLeft', 'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthUpperUpLeft', 'mouthUpperUpRight',
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'cheekPuff', 'cheekSquintLeft',
  'cheekSquintRight', 'noseSneerLeft', 'noseSneerRight', 'tongueOut'
]);
export const HEAD_KEYS = Object.freeze(['yaw', 'pitch', 'roll', 'x', 'y', 'z']);

/* The takes, in the order the page asks for them. The phone call is the Floor 6 shot: answer, listen, react. */
export const TAKES = Object.freeze({
  neutral: { label: 'Neutral', minMs: 3000, maxMs: 8000, needs: null,
    brief: 'Look straight at the camera, lips closed, face relaxed. Hold still until it stops.' },
  range: { label: 'Expression range', minMs: 4000, maxMs: 15000, needs: 'neutral',
    brief: 'Same seat, same light. Blink, look left and right, open your jaw wide, smile big, frown, puff your cheeks, raise your brows, then come back to neutral.' },
  call: { label: 'Floor 6 phone call', minMs: 5000, maxMs: 10000, needs: 'neutral',
    brief: 'The phone rings. Answer it, listen, react. Hold the phone on the side away from the camera so it does not cover your mouth.' }
});

/* The phone call's beats as fractions of the take, so they stretch with the length the performer picks (5 to 10 s). */
export const CALL_BEATS = Object.freeze([
  { at: 0, cue: 'Ring. Look down at the phone.' },
  { at: 0.12, cue: 'Answer. Bring it up to your ear.' },
  { at: 0.3, cue: 'Listen.' },
  { at: 0.65, cue: 'React.' },
  { at: 0.92, cue: 'Hold it.' }
]);

export function callBeats(lengthMs) {
  const len = clampLength(lengthMs, TAKES.call);
  return CALL_BEATS.map((b) => ({ atMs: Math.round(b.at * len), cue: b.cue }));
}
export function beatAt(beats, elapsedMs) {
  let cur = beats[0];
  for (const b of beats) if (elapsedMs >= b.atMs) cur = b;
  return cur;
}
export function clampLength(ms, take) {
  const n = Number(ms);
  return Math.max(take.minMs, Math.min(take.maxMs, Number.isFinite(n) ? n : take.maxMs));
}

const round = (v, d) => { const k = 10 ** d; return Math.round(v * k) / k; };
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/* Yaw (about Y), pitch (about X), roll (about Z) in degrees and translation in cm, from a 4x4 transform. Same
   decomposition as face_curves.py's pose(); MediaPipe's JS matrix is column-major, so element (r, c) is data[c*4+r]. */
export function poseFromMatrix(data) {
  if (!data || data.length < 16) return null;
  const m = (r, c) => Number(data[c * 4 + r]);
  const sy = -m(1, 2);
  const pitch = Math.asin(Math.max(-1, Math.min(1, sy)));
  let yaw, roll;
  if (Math.abs(sy) < 0.9999) { yaw = Math.atan2(m(0, 2), m(2, 2)); roll = Math.atan2(m(1, 0), m(1, 1)); }
  else { yaw = Math.atan2(-m(2, 0), m(0, 0)); roll = 0; }
  const deg = 180 / Math.PI;
  return { yaw: yaw * deg, pitch: pitch * deg, roll: roll * deg, x: m(0, 3), y: m(1, 3), z: m(2, 3) };
}

/* MediaPipe's result for one frame → a sample. Keeps the category scores and the matrix, nothing else. */
export function sampleFromResult(t, result) {
  const cats = result && result.faceBlendshapes && result.faceBlendshapes[0] && result.faceBlendshapes[0].categories;
  if (!cats || !cats.length) return { t, bs: null, m: null };
  const bs = {};
  for (const c of cats) if (c.categoryName && c.categoryName !== '_neutral') bs[c.categoryName] = Number(c.score) || 0;
  const mat = result.facialTransformationMatrixes && result.facialTransformationMatrixes[0];
  return { t, bs, m: mat && mat.data ? Array.from(mat.data, Number) : null };
}

/* Samples (any rate, any spacing) → constant-rate curves in face_curves.py's shape. Frame i sits at i / fps on the
   take's own clock. Between two tracked samples no more than MAX_BRIDGE_MS apart a frame is interpolated, so a camera
   that delivers fewer frames than the curve rate (many webcams give 15 to 25 in dim light) still tracks every frame;
   a frame next to one tracked sample within half that window takes it. Anywhere else (the face was lost, or the
   phone covered it) the frame holds the last tracked values and is marked 0 in "detected", as face_curves.py does. */
export const MAX_BRIDGE_MS = 120;
export function resample(samples, { fps = DEFAULT_FPS, durationMs, source = '', model = '' } = {}) {
  const list = (samples || []).filter((s) => s && Number.isFinite(s.t)).slice().sort((a, b) => a.t - b.t);
  const dur = Number.isFinite(durationMs) ? durationMs : (list.length ? list[list.length - 1].t : 0);
  const count = Math.max(0, Math.floor((dur / 1000) * fps + 1e-9));
  const names = [];
  for (const s of list) if (s.bs) for (const k of Object.keys(s.bs)) if (!names.includes(k)) names.push(k);
  names.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const blendshapes = Object.fromEntries(names.map((n) => [n, []]));
  const head = Object.fromEntries(HEAD_KEYS.map((k) => [k, []]));
  const detected = [];
  let j = 0, lastBs = {}, lastPose = { yaw: 0, pitch: 0, roll: 0, x: 0, y: 0, z: 0 };
  for (let i = 0; i < count; i++) {
    const at = (i * 1000) / fps;
    while (j + 1 < list.length && list[j + 1].t <= at) j++;
    const a = list[j] && list[j].t <= at ? list[j] : null;           // the last sample at or before this frame
    const b = a ? list[j + 1] : list[j];                               // the first sample after it
    let bs = null, pose = null;
    if (a && b && a.bs && b.bs && b.t - a.t <= MAX_BRIDGE_MS) {
      const w = b.t === a.t ? 0 : (at - a.t) / (b.t - a.t);
      bs = {};
      for (const n of names) bs[n] = (a.bs[n] ?? 0) * (1 - w) + (b.bs[n] ?? 0) * w;
      const pa = poseFromMatrix(a.m), pb = poseFromMatrix(b.m);
      pose = pa && pb ? Object.fromEntries(HEAD_KEYS.map((k) => [k, pa[k] * (1 - w) + pb[k] * w])) : (pa || pb);
    } else {
      const near = [a, b].filter((s) => s && s.bs && Math.abs(s.t - at) <= MAX_BRIDGE_MS / 2)
        .sort((x, y) => Math.abs(x.t - at) - Math.abs(y.t - at))[0];
      if (near) { bs = near.bs; pose = poseFromMatrix(near.m); }
    }
    if (bs) { lastBs = bs; if (pose) lastPose = pose; }
    for (const n of names) blendshapes[n].push(round(lastBs[n] ?? 0, 4));
    for (const k of HEAD_KEYS) head[k].push(round(lastPose[k], 3));
    detected.push(bs ? 1 : 0);
  }
  const found = detected.reduce((x, y) => x + y, 0);
  return {
    schema: SCHEMA, source, model, fps, frames: count, detected_frames: found,
    coverage: count ? round(found / count, 3) : 0,
    blendshapes, head, detected, smooth: 0
  };
}
function order(name) { const i = ARKIT.indexOf(name); return i === -1 ? 999 : i; }

export function median(values) {
  const v = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!v.length) return 0;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export const MIN_NEUTRAL_FRAMES = 12;
export const MIN_COVERAGE = 0.65;

/* The neutral take's rest face, from its tracked frames only: each expression's median weight and the median head pose. */
export function baselineOf(neutral) {
  const keep = (series) => series.filter((_, i) => neutral.detected[i]);
  const found = neutral.detected.reduce((a, b) => a + b, 0);
  if (found < MIN_NEUTRAL_FRAMES || neutral.coverage < MIN_COVERAGE) {
    throw new Error('The neutral take did not track well enough. Retake it facing the camera in even light.');
  }
  return {
    blendshapes: Object.fromEntries(Object.entries(neutral.blendshapes).map(([k, s]) => [k, round(median(keep(s)), 4)])),
    head: Object.fromEntries(HEAD_KEYS.map((k) => [k, round(median(keep(neutral.head[k])), 3)]))
  };
}

/* A take's curves made relative to the neutral rest face: weight − rest weight, clamped to 0..1; head angles and
   position minus the rest pose. The result keeps face_curves.py's shape, so the Blender build reads it as is. */
export function calibrate(neutral, take) {
  if (!neutral || neutral.schema !== SCHEMA || !take || take.schema !== SCHEMA) throw new Error('Both takes need tracked curves.');
  if (neutral.fps !== take.fps) throw new Error('The takes were resampled at different frame rates.');
  if (take.coverage < MIN_COVERAGE) throw new Error('This take lost the face for too long. Retake it with the phone on the far side.');
  const base = baselineOf(neutral);
  const blendshapes = Object.fromEntries(Object.entries(take.blendshapes)
    .map(([k, s]) => [k, s.map((v) => round(clamp01(v - (base.blendshapes[k] ?? 0)), 4))]));
  const head = Object.fromEntries(HEAD_KEYS.map((k) => [k, take.head[k].map((v) => round(v - base.head[k], 3))]));
  return { ...take, blendshapes, head,
    calibration: { neutral_source: neutral.source, neutral_tracked_frames: neutral.detected_frames, baseline: base,
      head_pose_reference: 'neutral-take-median', method: 'neutral median subtracted, clamped 0..1' } };
}

/* ARKit curve CSV for Unreal: Time (seconds), then each ARKit curve present in PascalCase, then HeadYaw, HeadPitch and
   HeadRoll in degrees and a Detected column. tools/face-studio/unreal_import_face_take.py reads exactly this. */
export function arkitCsv(curves) {
  const names = ARKIT.filter((n) => curves.blendshapes[n]);
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const rows = [['Time', ...names.map(cap), 'HeadYaw', 'HeadPitch', 'HeadRoll', 'Detected'].join(',')];
  for (let i = 0; i < curves.frames; i++) {
    rows.push([round(i / curves.fps, 4), ...names.map((n) => curves.blendshapes[n][i]),
      curves.head.yaw[i], curves.head.pitch[i], curves.head.roll[i], curves.detected[i]].join(','));
  }
  return rows.join('\n') + '\n';
}

export function extensionFor(mime) {
  return /mp4/i.test(String(mime)) ? 'mp4' : 'webm';
}

/* Every file a finished session writes, named so the Prime tools and the Unreal script find them. `takes` is
   { kind: { blob, mime, durationMs, curves } }. Calibrated files appear only when the neutral tracked well enough. */
export function sessionFiles(takes, { createdAt = new Date().toISOString(), model = {}, app = 'face-studio.html' } = {}) {
  const files = [];
  const notes = [];
  const neutral = takes.neutral && takes.neutral.curves;
  for (const kind of Object.keys(TAKES)) {
    const t = takes[kind];
    if (!t) continue;
    if (t.blob) files.push({ name: `${kind}.${extensionFor(t.mime)}`, data: t.blob });
    if (!t.curves) { notes.push(`${kind}: no tracking in the browser; run face_curves.py on ${kind}.${extensionFor(t.mime)} on Prime.`); continue; }
    files.push({ name: `${kind}.curves.json`, data: JSON.stringify(t.curves) });
    if (kind === 'neutral' || !neutral) continue;
    try {
      const cal = calibrate(neutral, t.curves);
      files.push({ name: `${kind}.calibrated.curves.json`, data: JSON.stringify(cal) });
      files.push({ name: `${kind}.arkit.csv`, data: arkitCsv(cal) });
    } catch (e) {
      notes.push(`${kind}: not calibrated (${e.message})`);
      files.push({ name: `${kind}.arkit.csv`, data: arkitCsv(t.curves) });
    }
  }
  const manifest = {
    schema: SESSION_SCHEMA, created_at: createdAt, app, use: 'facial animation only; not for identifying anyone',
    storage: 'saved by the performer to their own disk; nothing was uploaded',
    model,
    takes: Object.fromEntries(Object.entries(takes).filter(([k, t]) => t && TAKES[k]).map(([k, t]) => [k, {
      duration_ms: Math.round(t.durationMs || 0), mime: t.mime || null,
      fps: t.curves ? t.curves.fps : null, frames: t.curves ? t.curves.frames : null,
      coverage: t.curves ? t.curves.coverage : null
    }])),
    files: files.map((f) => f.name).concat(['session.json', 'NEXT-STEPS.txt']),
    notes
  };
  files.push({ name: 'session.json', data: JSON.stringify(manifest, null, 2) });
  files.push({ name: 'NEXT-STEPS.txt', data: nextSteps(manifest) });
  return files;
}

export function nextSteps(manifest) {
  const has = (n) => manifest.files.includes(n);
  const lines = [
    'Face Capture Studio session', '',
    'Everything in this folder stays on your disk. Use it for animation only.', ''
  ];
  if (has('call.arkit.csv')) {
    lines.push('UNREAL (the Floor 6 phone call):',
      '  1. In the Unreal Editor: Tools > Execute Python Script, pick unreal_import_face_take.py from',
      '     the mccluster repo (tools/face-studio/), after setting CSV_PATH to this folder\'s call.arkit.csv',
      '     and FACE_SKELETON to your face rig\'s skeleton.',
      '  2. It makes an AnimSequence of ARKit curves. Play it through the face Anim Blueprint\'s ARKit mapping',
      '     pose (for a MetaHuman: mh_arkit_mapping_pose), the same path Live Link Face uses.', '');
  }
  if (has('call.calibrated.curves.json')) {
    lines.push('BLENDER (proof_phone_call.blend, on Prime):',
      '  blender proof_phone_call.blend -b --python tools\\table-read\\prime\\blender_table_read.py -- --curves MATTHEW=call.calibrated.curves.json ...',
      '  (see docs/creator/GET-IT-BACK-60S-PRIME-HANDOFF.md for the full command).', '');
  }
  if (manifest.notes.length) lines.push('NOTES:', ...manifest.notes.map((n) => '  - ' + n), '');
  return lines.join('\n');
}

export function sessionFolderName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `face-capture-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}
