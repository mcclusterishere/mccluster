/* FACE CAPTURE STUDIO (owner, 2026-11-29: "i need the studio deployed and fully finished end to end to finish a face
   capture ... its own module in the web app for admin").

   The Prime proof (the Face Capture Studio Proof folder on Prime) carried over and finished:
   consent → camera (never the microphone) → neutral take → expression range → the Floor 6 phone call
   (answer, listen, react; 5 to 10 s, with cues) → review and retake → tracked in this browser → saved to a folder the
   performer picks, with curves for Blender and Unreal.

   Loaded only after js/owner-only.mjs has the server's yes for the house owner. Footage stays on this device:
   IndexedDB for recovery, and the performer's own disk when they save. No upload, no AI service, no paid generation,
   and nothing that identifies a person: only expression weights and head angles are computed. */
import { TAKES, MAX_TAKE_MS, callBeats, beatAt, clampLength, resample, sampleFromResult, sessionFiles, sessionFolderName,
  extensionFor, calibrate } from './curves.mjs';
import { createTracker, MODEL_INFO } from './tracker.mjs';
import * as store from './store.mjs';

const $ = (id) => document.getElementById(id);
const KINDS = Object.keys(TAKES);
const COUNTDOWN_MS = 3000;
const LOW_COVERAGE = 0.8;

const state = {
  stream: null, attempt: 0,
  tracker: null, trackerError: null, trackerLoading: null,
  loopOn: false, lastSample: null,
  takes: {}, persistent: false,
  current: null,          // { kind, phase: 'countdown'|'recording', rec, chunks, samples, start, limitMs, timer, beats }
  reviewURL: null, armedNeutral: false, saving: false
};

function status(text) { $('fsStatus').textContent = text; }
function trackerStatus(text) { $('fsTracker').textContent = text; }
function fmt(ms) { return (ms / 1000).toFixed(1) + ' s'; }
function pct(v) { return Math.round(v * 100) + '%'; }

/* ---------- controls ---------- */

function render() {
  const consent = $('fsConsent').checked, live = !!state.stream, busy = !!state.current;
  $('fsEnable').disabled = !consent || live || busy;
  $('fsStop').disabled = !busy;
  $('fsStop').textContent = state.current && state.current.phase === 'countdown' ? 'Cancel' : 'Stop take';
  for (const kind of KINDS) {
    const t = state.takes[kind], spec = TAKES[kind];
    const card = document.querySelector(`[data-take="${kind}"]`);
    const btn = card.querySelector('[data-record]');
    const blocked = spec.needs && !state.takes[spec.needs];
    btn.disabled = !consent || !live || busy || blocked;
    const others = KINDS.filter((k) => k !== 'neutral' && state.takes[k]).length;
    btn.textContent = !t ? 'Record' : (kind === 'neutral' && others && state.armedNeutral)
      ? `Tap again: retake and clear ${others} take${others > 1 ? 's' : ''}` : 'Retake';
    const info = card.querySelector('[data-state]');
    card.dataset.done = t ? 'true' : 'false';
    if (!t) info.textContent = blocked ? 'Record the neutral take first.' : 'Not recorded yet.';
    else {
      const c = t.curves;
      info.textContent = fmt(t.durationMs) + (c ? ` · face tracked in ${pct(c.coverage)} of ${c.frames} frames` : ' · not tracked here (tracker unavailable)');
      if (c && c.coverage < LOW_COVERAGE) info.textContent += kind === 'call' ? '. The phone covered your face: hold it on the far side and retake.' : '. Low tracking: face the camera in even light and retake.';
    }
    card.classList.toggle('is-live', !!(state.current && state.current.kind === kind));
  }
  const choice = $('fsChoice');
  for (const opt of choice.options) opt.disabled = !state.takes[opt.value];
  const hasAny = KINDS.some((k) => state.takes[k]);
  $('fsDownloadTake').disabled = busy || !state.takes[choice.value];
  $('fsSaveFolder').disabled = busy || !hasAny || state.saving;
  $('fsSaveFiles').disabled = busy || !hasAny || state.saving;
  $('fsSaveFolder').hidden = typeof window.showDirectoryPicker !== 'function';
  $('fsFiles').textContent = hasAny ? planFiles().map((f) => f.name).join(' · ') : 'Record a take to see what will be saved.';
}

function planFiles() {
  return sessionFiles(state.takes, { model: MODEL_INFO });
}

/* ---------- review ---------- */

function renderReview() {
  if (state.reviewURL) URL.revokeObjectURL(state.reviewURL);
  const t = state.takes[$('fsChoice').value];
  state.reviewURL = t ? URL.createObjectURL(t.blob) : null;
  const v = $('fsReview');
  if (state.reviewURL) v.src = state.reviewURL; else { v.removeAttribute('src'); v.load(); }
  const sum = $('fsSummary');
  sum.textContent = '';
  if (t && t.curves) {
    let c = t.curves, label = 'raw';
    if ($('fsChoice').value !== 'neutral' && state.takes.neutral && state.takes.neutral.curves) {
      try { c = calibrate(state.takes.neutral.curves, t.curves); label = 'against your neutral'; } catch (e) { /* raw */ }
    }
    const peak = (n) => c.blendshapes[n] ? Math.max(...c.blendshapes[n]) : 0;
    const items = [['Jaw open', peak('jawOpen')], ['Smile', Math.max(peak('mouthSmileLeft'), peak('mouthSmileRight'))],
      ['Blink', Math.max(peak('eyeBlinkLeft'), peak('eyeBlinkRight'))], ['Brows up', peak('browInnerUp')]];
    sum.append(Object.assign(document.createElement('p'), { textContent: `Peak expression (${label}):` }));
    const ul = document.createElement('ul');
    for (const [name, v] of items) ul.append(Object.assign(document.createElement('li'), { textContent: `${name} ${pct(v)}` }));
    sum.append(ul);
  }
  render();
}

/* ---------- camera ---------- */

async function enable() {
  if (!$('fsConsent').checked || state.stream) return;
  const ticket = ++state.attempt;
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('this browser cannot open a camera here (it needs https).');
    const s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' }, audio: false });
    if (ticket !== state.attempt || !$('fsConsent').checked || state.stream) { s.getTracks().forEach((t) => t.stop()); return; }
    state.stream = s;
    $('fsCamera').srcObject = s;
    s.getVideoTracks().forEach((t) => { t.onended = () => withdraw('The camera was turned off.'); });
    status('Camera on. Nothing is saved or sent anywhere until you save it yourself.');
    ensureTracker();
    startLoop();
  } catch (e) {
    if (ticket === state.attempt) status('The camera could not start: ' + e.message);
  }
  render();
}

function stopCamera() {
  state.loopOn = false;
  if (state.stream) state.stream.getTracks().forEach((t) => t.stop());
  state.stream = null;
  $('fsCamera').srcObject = null;
  meters(null);
}

async function withdraw(reason) {
  const ticket = ++state.attempt;
  $('fsConsent').checked = false;
  cancelCurrent();
  stopCamera();
  state.takes = {};
  state.persistent = false;
  state.armedNeutral = false;
  renderReview();
  status('Camera stopped. Clearing the takes saved in this browser…');
  try { await store.clearAll(); } catch (e) {
    if (ticket !== state.attempt) return;
    status('Camera stopped and the takes on this page are cleared. This browser could not clear its saved takes. Clear this site’s browser data to remove those copies. Files you already saved stay on your disk.');
    render();
    return;
  }
  if (ticket !== state.attempt) return;
  status((reason ? reason + ' ' : '') + 'Camera stopped and the takes on this page and in this browser are cleared. Files you already saved stay on your disk.');
  render();
}

/* ---------- tracking ---------- */

function ensureTracker() {
  if (state.tracker || state.trackerLoading) return state.trackerLoading;
  state.trackerLoading = createTracker({ onProgress: trackerStatus }).then((t) => {
    state.tracker = t; state.trackerError = null;
    trackerStatus(`Face tracker ready (${t.delegate === 'GPU' ? 'graphics card' : 'processor'}). It runs on this computer only.`);
  }).catch((e) => {
    state.trackerError = e;
    trackerStatus('The face tracker could not load (' + e.message + '). You can still record; track the saved videos on Prime with face_curves.py.');
  }).finally(() => { state.trackerLoading = null; render(); });
  return state.trackerLoading;
}

function startLoop() {
  if (state.loopOn) return;
  state.loopOn = true;
  const video = $('fsCamera');
  const step = () => {
    if (!state.loopOn) return;
    if (state.tracker && video.readyState >= 2 && video.videoWidth) {
      const now = performance.now();
      let sample = null;
      try {
        const cur = state.current;
        sample = sampleFromResult(cur && cur.phase === 'recording' ? now - cur.start : 0, state.tracker.detect(video, now));
        if (cur && cur.phase === 'recording') cur.samples.push(sample);
      } catch (e) { /* one bad frame is a gap, not a failure */ }
      meters(sample);
    }
    tick();
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(step);
    else requestAnimationFrame(step);
  };
  if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(step);
  else requestAnimationFrame(step);
}

const METERS = [['jawOpen', 'Jaw'], ['eyeBlinkLeft', 'Blink L'], ['eyeBlinkRight', 'Blink R'], ['mouthSmileLeft', 'Smile'], ['browInnerUp', 'Brows']];
function meters(sample) {
  const face = $('fsFace');
  if (!sample) { face.textContent = state.stream ? (state.tracker ? 'Looking for your face…' : 'Tracker loading…') : 'Camera off'; face.dataset.on = 'false'; }
  else if (!sample.bs) { face.textContent = 'No face found'; face.dataset.on = 'false'; }
  else { face.textContent = 'Face tracked'; face.dataset.on = 'true'; }
  for (const [name] of METERS) {
    const bar = document.querySelector(`[data-meter="${name}"]`);
    if (bar) bar.style.setProperty('--v', String(sample && sample.bs ? Math.max(0, Math.min(1, sample.bs[name] || 0)) : 0));
  }
}

/* ---------- takes ---------- */

function cueFor(kind) {
  if (kind === 'call') return callBeats(Number($('fsCallLength').value) * 1000);
  return [{ atMs: 0, cue: TAKES[kind].brief }];
}

function tick() {
  const cur = state.current, cue = $('fsCue'), clock = $('fsClock');
  if (!cur) { cue.textContent = ''; clock.textContent = ''; return; }
  const now = performance.now();
  if (cur.phase === 'countdown') {
    const left = Math.ceil((cur.goAt - now) / 1000);
    cue.textContent = TAKES[cur.kind].label + ' in ' + Math.max(1, left) + '…';
    clock.textContent = '';
    if (now >= cur.goAt) startRecording(cur);
    return;
  }
  const el = now - cur.start;
  cue.textContent = beatAt(cur.beats, el).cue;
  clock.textContent = fmt(el) + ' / ' + fmt(cur.limitMs);
}

function begin(kind) {
  if (!$('fsConsent').checked || !state.stream || state.current) return;
  const spec = TAKES[kind];
  if (spec.needs && !state.takes[spec.needs]) return;
  if (kind === 'neutral' && state.takes.neutral && KINDS.some((k) => k !== 'neutral' && state.takes[k]) && !state.armedNeutral) {
    state.armedNeutral = true; render();
    status('A new neutral changes the calibration, so retaking it clears the other takes. Tap again to go ahead.');
    return;
  }
  state.armedNeutral = false;
  const limitMs = kind === 'call' ? clampLength(Number($('fsCallLength').value) * 1000, spec) : spec.maxMs;
  state.current = { kind, phase: 'countdown', goAt: performance.now() + COUNTDOWN_MS, limitMs, beats: cueFor(kind), samples: [], chunks: [] };
  if (!state.loopOn) startLoop();
  status(spec.brief);
  render();
}

function startRecording(cur) {
  if (state.current !== cur || !state.stream) return;
  try {
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(state.stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
    cur.rec = rec; cur.phase = 'recording'; cur.start = performance.now();
    rec.ondataavailable = (e) => { if (e.data && e.data.size) cur.chunks.push(e.data); };
    rec.onerror = () => { if (state.current === cur) { clearTimeout(cur.timer); state.current = null; status('The recorder failed. Try the take again.'); render(); } };
    rec.onstop = () => finish(cur, rec);
    rec.start(250);
    cur.timer = setTimeout(() => { if (state.current === cur && rec.state === 'recording') rec.stop(); }, Math.min(cur.limitMs, MAX_TAKE_MS));
    render();
  } catch (e) {
    state.current = null;
    status('Recording could not start: ' + e.message);
    render();
  }
}

async function finish(cur, rec) {
  clearTimeout(cur.timer);
  if (state.current !== cur) return;
  const ticket = state.attempt;
  state.current = null;
  const durationMs = performance.now() - cur.start;
  const spec = TAKES[cur.kind];
  const blob = new Blob(cur.chunks, { type: rec.mimeType || (cur.chunks[0] && cur.chunks[0].type) || 'video/webm' });
  if (!blob.size || durationMs < spec.minMs - 150) {
    status(`That take was too short. ${spec.label} needs at least ${fmt(spec.minMs)}.`);
    render();
    return;
  }
  const mime = blob.type;
  const curves = state.tracker && cur.samples.length
    ? resample(cur.samples, { durationMs, source: `${cur.kind}.${extensionFor(mime)}`, model: MODEL_INFO.name })
    : null;
  const take = { kind: cur.kind, blob, mime, durationMs, curves, at: new Date().toISOString() };
  const cleared = [];
  if (cur.kind === 'neutral') for (const k of KINDS) if (k !== 'neutral' && state.takes[k]) { delete state.takes[k]; cleared.push(k); }
  state.takes[cur.kind] = take;
  try {
    for (const k of cleared) {
      await store.deleteTake(k);
      if (ticket !== state.attempt) return;
    }
    await store.saveTake(take);
    if (ticket !== state.attempt) return;
    state.persistent = true;
  } catch (e) { if (ticket === state.attempt) state.persistent = false; }
  if (ticket !== state.attempt) return;
  $('fsChoice').value = cur.kind;
  renderReview();
  const next = cur.kind === 'neutral' ? ' Next: the expression range, then the phone call.' : cur.kind === 'range' ? ' Next: the Floor 6 phone call.' : ' Review it, retake if you like, then save the session.';
  status(`${spec.label} recorded (${fmt(durationMs)}).` + (state.persistent ? ' Kept in this browser until you clear it.' : ' This browser cannot keep it after a reload, so save it before you leave.') + next);
}

function cancelCurrent() {
  const cur = state.current;
  if (!cur) return;
  state.current = null;
  clearTimeout(cur.timer);
  if (cur.rec && cur.rec.state === 'recording') { cur.rec.onstop = null; cur.rec.stop(); }
}

function stop() {
  const cur = state.current;
  if (!cur) return;
  if (cur.phase === 'countdown') { cancelCurrent(); status('Take cancelled.'); render(); return; }
  if (cur.rec && cur.rec.state === 'recording') cur.rec.stop();
}

/* ---------- saving ---------- */

function download(name, data) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: /\.csv$/.test(name) ? 'text/csv' : /\.json$/.test(name) ? 'application/json' : 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function downloadTake() {
  const kind = $('fsChoice').value, t = state.takes[kind];
  if (!t || state.current) return;
  download(`${kind}.${extensionFor(t.mime)}`, t.blob);
}

async function saveToFolder() {
  if (state.saving || typeof window.showDirectoryPicker !== 'function') return;
  state.saving = true; render();
  try {
    const root = await window.showDirectoryPicker({ id: 'face-capture', mode: 'readwrite', startIn: 'documents' });
    const name = sessionFolderName();
    const dir = await root.getDirectoryHandle(name, { create: true });
    const files = planFiles();
    for (const f of files) {
      const handle = await dir.getFileHandle(f.name, { create: true });
      const w = await handle.createWritable();
      await w.write(f.data);
      await w.close();
    }
    status(`Saved ${files.length} files to the folder ${name}. Open NEXT-STEPS.txt there for Unreal and Blender.`);
  } catch (e) {
    status(e && e.name === 'AbortError' ? 'Save cancelled. Nothing was written.' : 'The folder could not be written (' + (e && e.message) + '). Use Download files instead.');
  } finally { state.saving = false; render(); }
}

async function saveFiles() {
  if (state.saving) return;
  state.saving = true; render();
  const files = planFiles();
  for (const f of files) { download(f.name, f.data); await new Promise((r) => setTimeout(r, 350)); }
  state.saving = false;
  status(`Downloaded ${files.length} files. Move them into one folder together; NEXT-STEPS.txt says what each is for.`);
  render();
}

/* ---------- start ---------- */

async function restore() {
  const ticket = state.attempt;
  const persistent = await store.available();
  if (ticket !== state.attempt) return;
  if (!persistent) { status('This browser will not keep takes after a reload (storage is blocked). Save each session before you leave.'); return; }
  try {
    const saved = await store.loadTakes();
    if (ticket !== state.attempt) return;
    const kinds = KINDS.filter((k) => saved[k]);
    if (!kinds.length) return;
    state.takes = saved; state.persistent = true;
    $('fsChoice').value = kinds[kinds.length - 1];
    renderReview();
    status(`Restored ${kinds.length} take${kinds.length > 1 ? 's' : ''} from this browser (${kinds.map((k) => TAKES[k].label).join(', ')}). Tick permission to record more, or save them now.`);
  } catch (e) { /* start empty */ }
}

function wire() {
  $('fsConsent').addEventListener('change', () => { if ($('fsConsent').checked) { status('Permission given. Turn on the camera when you are ready.'); render(); } else withdraw(); });
  $('fsEnable').addEventListener('click', enable);
  $('fsWithdraw').addEventListener('click', () => withdraw());
  $('fsStop').addEventListener('click', stop);
  for (const kind of KINDS) document.querySelector(`[data-take="${kind}"] [data-record]`).addEventListener('click', () => begin(kind));
  $('fsCallLength').addEventListener('input', () => { $('fsCallLengthOut').textContent = $('fsCallLength').value + ' s'; });
  $('fsChoice').addEventListener('change', renderReview);
  $('fsDownloadTake').addEventListener('click', downloadTake);
  $('fsSaveFolder').addEventListener('click', saveToFolder);
  $('fsSaveFiles').addEventListener('click', saveFiles);
  window.addEventListener('pagehide', () => { cancelCurrent(); stopCamera(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && state.current) { cancelCurrent(); status('The take stopped because the page was hidden. Record it again.'); render(); } });
}

wire();
render();
meters(null);
restore().finally(render);
window.__faceStudio = { state }; // read-only view for the browser checks
