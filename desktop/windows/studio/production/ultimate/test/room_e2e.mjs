// End-to-end rehearsal of the Ultimate Studio room on one PC: a director browser and two SIMULATED phones (headless
// Edge at 390x844 with fake camera/mic files). Proves join, consent, shared cue, self-preview, peer media, explicit
// capture start, separate tracks, completeness, a dropped phone marked incomplete, and the review page.
// It does not replace two real phones: it is the regression check that runs before one.
//
//   node room_e2e.mjs --edge <msedge.exe> --out <dir> [--matthew-video a.y4m] [--matthew-audio a.wav] [--dave-video b.y4m] [--dave-audio b.wav]
//                     [--director http://127.0.0.1:8480] [--actors https://127.0.0.1:8443]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const A = process.argv.slice(2);
const opt = (n, d) => (A.includes(n) ? A[A.indexOf(n) + 1] : d);
const EDGE = opt('--edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');
const OUT = opt('--out', path.join(os.tmpdir(), 'room-e2e'));
const DIRECTOR = opt('--director', 'http://127.0.0.1:8480');
const ACTORS = opt('--actors', 'https://127.0.0.1:8443');
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + JSON.stringify(detail) : '')); };

async function browser(name, port, extra) {
  const dir = path.join(OUT, 'profile-' + name);
  fs.rmSync(dir, { recursive: true, force: true });
  const args = ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check',
    '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required', '--window-size=390,844', ...extra];
  const proc = spawn(EDGE, args, { stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + port + '/json/version'); break; } catch { await sleep(200); } }
  return { proc, port, name };
}

async function page(b, url) {
  const t = await (await fetch('http://127.0.0.1:' + b.port + '/json/new?' + encodeURI(url), { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const wait = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
  const send = (method, params) => new Promise(res => { const i = ++id; wait.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: b.name !== 'director' });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error(b.name + ': ' + JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const until = async (expr, ms, label) => {
    const end = Date.now() + (ms || 15000);
    while (Date.now() < end) { try { if (await ev(expr)) return true; } catch { /* page loading */ } await sleep(250); }
    throw new Error('timed out: ' + (label || expr));
  };
  const shot = async (file) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, file), Buffer.from(r.result.data, 'base64')); };
  const nav = async (u) => { await send('Page.navigate', { url: u }); await sleep(800); };
  return { ev, until, shot, nav, close: () => ws.close() };
}

const fakeArgs = (v, a) => ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...(v ? ['--use-file-for-fake-video-capture=' + v] : []), ...(a ? ['--use-file-for-fake-audio-capture=' + a] : [])];

const bD = await browser('director', 9311, []);
const bM = await browser('matthew', 9312, fakeArgs(opt('--matthew-video'), opt('--matthew-audio')));
const bV = await browser('dave', 9313, fakeArgs(opt('--dave-video'), opt('--dave-audio')));
const all = [bD, bM, bV];
try {
  const D = await page(bD, DIRECTOR + '/director');
  await D.until("document.querySelectorAll('#invite button').length >= 2", 15000, 'director loaded');
  const api = (p, b) => D.ev(`fetch(${JSON.stringify(p)}, ${b ? `{method:'POST',headers:{'Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(b))}}` : '{}'}).then(r => r.json())`);
  const invM = await api('/api/invite', { actor: 'matthew' });
  const invV = await api('/api/invite', { actor: 'dave' });
  const urlM = ACTORS + '/a/' + invM.token, urlV = ACTORS + '/a/' + invV.token;
  check('director makes one invite per actor', invM.token && invV.token && invM.token !== invV.token);

  const M = await page(bM, urlM), V = await page(bV, urlV);
  for (const [P, name, face] of [[M, 'Matthew (sim)', true], [V, 'Dave (sim)', false]]) {
    await P.until("document.querySelector('#joinBtn')", 15000, 'actor page');
    await P.ev(`document.querySelector('#name').value=${JSON.stringify(name)}; document.querySelector('#joinBtn').click(); true`);
    await P.until("!document.querySelector('#consent').classList.contains('hidden')", 15000, 'consent shown');
    check(name + ': no camera before consent', await P.ev("!document.querySelector('#selfVideo').srcObject"));
    await P.ev(`document.querySelector('#sFace').checked=${face}; document.querySelector('#sUse').checked=true; document.querySelector('#cAgree').value='nope'; document.querySelector('#agreeBtn').click(); true`);
    await sleep(500);
    check(name + ': consent refused without AGREE', await P.ev("document.querySelector('#consentErr').textContent.length > 0"));
    await P.ev("document.querySelector('#cAgree').value='AGREE'; document.querySelector('#agreeBtn').click(); true");
    await P.until("!document.querySelector('#room').classList.contains('hidden')", 15000, 'room shown');
  }
  await M.until("document.querySelector('#otherVideo').videoWidth > 0", 25000, 'Matthew sees Dave');
  await V.until("document.querySelector('#otherVideo').videoWidth > 0", 25000, 'Dave sees Matthew');
  check('both phones see and hear each other (peer video + audio tracks)', await M.ev("document.querySelector('#otherVideo').srcObject.getAudioTracks().length>0") && await V.ev("document.querySelector('#otherVideo').srcObject.getAudioTracks().length>0"));
  check('both phones show a self-preview', await M.ev("!document.querySelector('#self').classList.contains('hidden') && document.querySelector('#selfVideo').videoWidth>0") && await V.ev("document.querySelector('#selfVideo').videoWidth>0"));
  await D.until("document.querySelectorAll('#tiles video').length >= 2 && [...document.querySelectorAll('#tiles video')].every(v => v.videoWidth > 0)", 25000, 'director sees both');
  check('director sees both actors live', true);

  await api('/api/cue', { action: 'goto', index: 14 });
  await sleep(1200);
  const cueM = await M.ev("+document.querySelector('.cue.now').dataset.i"), cueV = await V.ev("+document.querySelector('.cue.now').dataset.i");
  check('both phones highlight the same director cue', cueM === 14 && cueV === 14, { cueM, cueV });
  for (const [P, n] of [[M, 'matthew'], [V, 'dave']]) {
    const w = await P.ev('[document.documentElement.scrollWidth, document.documentElement.clientWidth]');
    check(n + ' phone at 390: no sideways scroll', w[0] === w[1], w);
  }
  check('capture is not offered before the director arms', await M.ev("document.querySelector('#capBtn').disabled"));

  // ---- take 1: both actors start explicitly, the director cues through the call and cuts
  const arm = await api('/api/take/arm', {});
  await M.until("!document.querySelector('#capBtn').disabled", 8000, 'armed on Matthew');
  await V.until("!document.querySelector('#capBtn').disabled", 8000, 'armed on Dave');
  await api('/api/cue', { action: 'countdown' });
  await M.ev("document.querySelector('#capBtn').click(); true");
  await V.ev("document.querySelector('#capBtn').click(); true");
  await M.until("!document.querySelector('#recbar').classList.contains('hidden') && document.querySelector('#recbar').textContent.includes('Dave')", 8000, 'rec banner');
  check('every phone shows who is recording', await V.ev("document.querySelector('#recbar').textContent.includes('Matthew')"));
  await M.shot('phone_matthew_recording.png'); await V.shot('phone_dave_recording.png'); await D.shot('director_recording.png');
  for (let k = 0; k < 3; k++) { await sleep(3000); await api('/api/cue', { action: 'next' }); }
  await sleep(3000);
  await api('/api/take/cut', {});
  let take1 = null;
  for (let i = 0; i < 60 && !(take1 && ['complete', 'incomplete'].includes(take1.state)); i++) { await sleep(1000); take1 = (await api('/api/takes')).takes.find(t => t.id === arm.take); }
  check('take 1 complete with four separate tracks', take1.state === 'complete' && Object.keys(take1.tracks).length === 4, { state: take1.state, tracks: Object.keys(take1.tracks), why: take1.incomplete_reasons });

  // ---- take 2: Dave's phone drops mid-take -> incomplete, never a successful take
  const arm2 = await api('/api/take/arm', {});
  await M.until("!document.querySelector('#capBtn').disabled", 8000);
  await V.until("!document.querySelector('#capBtn').disabled", 8000);
  await M.ev("document.querySelector('#capBtn').click(); true");
  await V.ev("document.querySelector('#capBtn').click(); true");
  await sleep(3000);
  V.close(); bV.proc.kill();
  await sleep(9000);
  await api('/api/take/cut', {});
  let take2 = null;
  for (let i = 0; i < 40 && !(take2 && ['complete', 'incomplete'].includes(take2.state)); i++) { await sleep(1000); take2 = (await api('/api/takes')).takes.find(t => t.id === arm2.take); }
  check('a dropped phone makes the take incomplete', take2.state === 'incomplete', take2.incomplete_reasons);

  // ---- review page: both tracks on the scrubber, frame stepping
  await D.nav(DIRECTOR + '/review#' + arm.take);
  await D.until("document.querySelectorAll('#lanes video').length >= 2 && [...document.querySelectorAll('#lanes video')].every(v => v.readyState >= 1)", 20000, 'review lanes');
  await D.ev("document.querySelector('#fwd10').click(); document.querySelector('#fwd1').click(); true");
  await sleep(400);
  check('review steps frame by frame', (await D.ev("document.querySelector('#tc').textContent")).includes('f11'), await D.ev("document.querySelector('#tc').textContent"));
  await D.shot('review_take1.png');
  fs.writeFileSync(path.join(OUT, 'takes.json'), JSON.stringify({ take1, take2 }, null, 1));
} catch (e) {
  check('rehearsal ran to the end', false, String(e && e.message || e));
} finally {
  for (const b of all) try { b.proc.kill(); } catch { /* gone */ }
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1));
  console.log(results.filter(r => r.ok).length + '/' + results.length + ' checks passed');
}
