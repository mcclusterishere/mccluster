/* Actor's phone: consent, call with the other actor, shared script, director cues, separate camera + mic recording. */
'use strict';
(() => {
  const { $, h, api } = Room;
  const token = location.pathname.split('/').pop();
  let me = null, script = [], state = null, local = null, mesh = null;
  const rec = { take: null, parts: {}, busy: false };

  const show = (id, on) => $(id).classList.toggle('hidden', !on);
  $('#name').value = localStorage.getItem('room.name') || '';

  $('#joinBtn').onclick = async () => {
    try {
      const name = $('#name').value.trim();
      if (!name) throw new Error('Type your name.');
      localStorage.setItem('room.name', name);
      await Room.syncClock();
      const j = await api('/api/join', { token, name });
      me = j; script = j.script;
      $('#title').textContent = j.title || 'Table read';
      $('#role').textContent = j.actor;
      $('#cName').value = name;
      show('#join', false);
      if (j.consent) enterRoom(j.consent); else show('#consent', true);
    } catch (e) { $('#joinErr').textContent = e.message; }
  };

  $('#agreeBtn').onclick = async () => {
    try {
      const scope = { camera: $('#sCam').checked, mic: $('#sMic').checked, face_tracking: $('#sFace').checked, episode_use: $('#sUse').checked };
      const r = await api('/api/consent', { pid: me.pid, name: $('#cName').value, agree: $('#cAgree').value, scope });
      enterRoom(r.consent);
    } catch (e) { $('#consentErr').textContent = e.message; }
  };

  $('#withdrawBtn').onclick = async () => {
    if (!confirm('Withdraw your consent? Any capture stops now and nothing new can be recorded or processed.')) return;
    await stopCapture('consent withdrawn');
    await api('/api/consent/withdraw', { pid: me.pid }).catch(() => {});
    if (local) local.getTracks().forEach(t => t.stop());
    local = null;
    show('#room', false); show('#dock', false); show('#self', false); show('#consent', true);
  };

  async function enterRoom(consent) {
    me.consent = consent;
    show('#consent', false);
    $('#consentNote').textContent = 'You agreed as ' + consent.name + ' (' + Object.entries(consent.scope).filter(([, v]) => v).map(([k]) => k.replace('_', ' ')).join(', ') + '). Withdraw any time.';
    const s = consent.scope;
    try {
      local = await navigator.mediaDevices.getUserMedia({
        video: s.camera ? { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 960 }, frameRate: { ideal: 30 } } : false,
        audio: s.mic ? { echoCancellation: true, noiseSuppression: false, autoGainControl: false, channelCount: 1 } : false,
      });
    } catch (e) {
      $('#consentNote').textContent = 'Camera or microphone was blocked: ' + e.message + '. Allow it in the browser and rejoin.';
      return;
    }
    $('#selfVideo').srcObject = local;
    show('#room', true); show('#dock', true); show('#self', s.camera);
    renderScript();
    mesh = Room.mesh(me.pid, () => local, (pid, stream) => {
      $('#otherVideo').srcObject = stream;
      const p = state && state.participants.find(x => x.pid === pid);
      $('#otherWho').textContent = p ? (p.name || p.actor || 'Director') : 'Connected';
    }, () => { $('#otherWho').textContent = 'The other actor left'; });
    Room.poller(me.pid, onState, onSignal, () => { $('#net').textContent = 'reconnecting'; $('#net').className = 'pill warn'; });
  }

  // ---- the movable self-preview
  (() => {
    const el = $('#self');
    let sx = 0, sy = 0, ox = 0, oy = 0, drag = false;
    el.addEventListener('pointerdown', e => { drag = true; el.setPointerCapture(e.pointerId); const r = el.getBoundingClientRect(); sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top; });
    el.addEventListener('pointermove', e => {
      if (!drag) return;
      const w = el.offsetWidth, hgt = el.offsetHeight;
      const x = Math.max(4, Math.min(innerWidth - w - 4, ox + e.clientX - sx));
      const y = Math.max(4, Math.min(innerHeight - hgt - 4, oy + e.clientY - sy));
      Object.assign(el.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
    });
    el.addEventListener('pointerup', () => { drag = false; });
  })();

  function renderScript() {
    const box = $('#script');
    box.replaceChildren(...script.map(c => h('div', { class: 'cue ' + c.kind + (c.speaker === me.actor ? ' mine' : ''), 'data-i': c.i },
      c.kind === 'line' ? [h('span', { class: 'spk' }, (c.name || c.speaker).toUpperCase() + (c.speaker === me.actor ? '  (you)' : '')), c.text] : [h('em', {}, c.text)])));
  }

  let lastCue = -1, countTimer = null;
  function onState(s) {
    state = s;
    $('#net').textContent = 'in the room'; $('#net').className = 'pill ok';
    if (s.cue !== lastCue) {   // the director moves the cue; the phone never scrolls on a timer
      lastCue = s.cue;
      document.querySelectorAll('.cue').forEach(el => el.classList.toggle('now', +el.dataset.i === s.cue));
      const cur = document.querySelector('.cue.now');
      if (cur) cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    show('#pausedTag', s.paused);
    if (s.countdown_at && Room.now() < s.countdown_at + 600) {
      clearInterval(countTimer);
      const tick = () => {
        const left = s.countdown_at - Room.now();
        if (left <= -600) { show('#count', false); clearInterval(countTimer); return; }
        $('#count').textContent = left > 0 ? String(Math.ceil(left / 1000)) : 'Action';
        show('#count', true);
      };
      tick(); countTimer = setInterval(tick, 100);
    }
    const recs = s.participants.filter(p => p.recording.length);
    $('#recbar').textContent = recs.length ? 'Recording now: ' + recs.map(p => (p.name || p.actor) + ' (' + p.recording.map(t => t === 'video' ? 'camera' : 'mic').join(', ') + ')').join(' and ') : '';
    show('#recbar', recs.length > 0);
    const armed = s.take && (s.take.state === 'armed' || s.take.state === 'rolling');
    $('#capBtn').disabled = !armed || !!rec.take || !me.consent;
    $('#capBtn').textContent = armed ? 'Start test capture' : 'Waiting for the director';
    $('#stopBtn').disabled = !rec.take;
    if (rec.take && (!s.take || s.take.id !== rec.take || !armed)) stopCapture('director cut');
    if (mesh) mesh.sync(s.participants);
  }

  async function onSignal(from, data) {
    if (from === 'room') {
      if (data.type === 'stop') await stopCapture(data.reason || 'director cut');
      return;
    }
    if (mesh) await mesh.signal(from, data);
  }

  // ---- capture: two recorders (camera only, mic only) on the shared session clock
  function pick(kind) {
    const c = kind === 'video'
      ? ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4']
      : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4'];
    return c.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }

  async function upload(take, track, seq, blob, tries) {
    for (let i = 0; i < (tries || 4); i++) {
      try {
        const r = await fetch('/api/chunk?pid=' + me.pid + '&take=' + take + '&track=' + track + '&seq=' + seq, { method: 'POST', body: blob });
        if (r.ok) return true;
      } catch (_) { /* retry */ }
      await new Promise(res => setTimeout(res, 400 * (i + 1)));
    }
    return false;
  }

  $('#capBtn').onclick = async () => {
    if (!state || !state.take || rec.take) return;
    const take = state.take.id;
    rec.take = take; rec.parts = {};
    $('#capBtn').disabled = true;
    for (const kind of ['video', 'audio']) {
      const tracks = kind === 'video' ? local.getVideoTracks() : local.getAudioTracks();
      if (!tracks.length) continue;
      const mime = pick(kind);
      const mr = new MediaRecorder(new MediaStream(tracks), mime ? { mimeType: mime } : undefined);
      const part = { mr, seq: 0, uploads: [], failed: false, kind };
      rec.parts[kind] = part;
      let started;
      part.started = new Promise(res => { started = res; });
      mr.onstart = () => api('/api/rec/start', { pid: me.pid, take, track: kind, mime: mr.mimeType || mime, t_start: Math.round(Room.now()) })
        .then(() => started(true))
        .catch(e => { started(false); part.failed = true; alert('The room refused the capture: ' + e.message); try { mr.stop(); } catch (_) { /* stopped */ } });
      mr.ondataavailable = e => {
        if (!e.data || !e.data.size) return;
        const seq = part.seq++;
        part.uploads.push(part.started.then(ok => ok && upload(take, kind, seq, e.data)).then(ok => { if (!ok) part.failed = true; }));
      };
      mr.onerror = () => { part.failed = true; };
      mr.start(1000);
    }
    $('#stopBtn').disabled = false;
  };

  async function stopCapture(reason) {
    if (!rec.take || rec.busy) return;
    rec.busy = true;
    const take = rec.take;
    const parts = Object.values(rec.parts);
    await Promise.all(parts.map(p => new Promise(res => {
      if (p.mr.state === 'inactive') return res();
      p.mr.addEventListener('stop', () => setTimeout(res, 50), { once: true });
      try { p.mr.stop(); } catch (_) { res(); }
    })));
    for (const p of parts) {
      await Promise.all(p.uploads);
      await api('/api/rec/final', { pid: me.pid, take, track: p.kind, chunks: p.seq, t_end: Math.round(Room.now()), reason: p.failed ? 'error' : reason })
        .catch(() => {});
    }
    rec.take = null; rec.parts = {}; rec.busy = false;
    $('#stopBtn').disabled = true;
  }
  $('#stopBtn').onclick = () => stopCapture('actor stopped');
})();
