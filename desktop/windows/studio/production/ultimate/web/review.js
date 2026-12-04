/* Project-admin review: both actors' tracks on one scrubber, frame stepping, in/out on a reaction, preview against the
   other actor's line, save/approve with actor, take, cue, target shot and source timestamps; process, apply, compare,
   remove and rerender one shot. The source take is never modified. */
'use strict';
(async () => {
  const { $, h, api, fmt } = Room;
  const FPS = 24;
  const info = await api('/api/info');
  let takes = [], take = null, media = {}, dur = 1, t = 0, playing = false, rangeStop = null, mark = { in: null, out: null };

  // ---- target lists
  $('#selActor').replaceChildren(...info.cast.map(c => h('option', { value: c.id }, c.name)));
  const cues = (info.cues || []).map(c => ({ id: c.id, label: c.label, listener: c.listener, shot: c.reaction_shot }));
  $('#selCue').replaceChildren(h('option', { value: '' }, '(none)'), ...cues.map(c => h('option', { value: c.id }, c.label)));
  $('#selShot').replaceChildren(...info.shots.map(s => h('option', { value: s.id }, s.id + ' · ' + s.camera + (s.reaction ? ' · reaction' : ''))));
  $('#selCue').onchange = () => {
    const c = cues.find(x => x.id === $('#selCue').value);
    if (c) { if (c.shot) $('#selShot').value = c.shot; if (c.listener) $('#selActor').value = c.listener; }
  };
  if (cues[0]) { $('#selCue').value = cues[0].id; $('#selCue').onchange(); }

  async function loadTakes() {
    takes = (await api('/api/takes')).takes;
    const want = location.hash.slice(1) || (takes.length ? takes[takes.length - 1].id : '');
    $('#takeSel').replaceChildren(...takes.map(x => h('option', { value: x.id }, x.id + ' · ' + x.state)));
    if (want) { $('#takeSel').value = want; openTake(want); }
  }
  $('#takeSel').onchange = () => { location.hash = $('#takeSel').value; openTake($('#takeSel').value); };

  function openTake(id) {
    take = takes.find(x => x.id === id);
    if (!take) return;
    pause();
    media = {};
    $('#takeState').replaceChildren(h('span', { class: 'pill ' + (take.state === 'complete' ? 'ok' : 'bad') }, take.state), ' recorded on ', take.device || '');
    $('#takeWhy').textContent = take.incomplete_reasons.length ? 'Incomplete: ' + take.incomplete_reasons.join('; ') : '';
    const lanes = $('#lanes');
    lanes.replaceChildren();
    const actors = [...new Set(Object.values(take.tracks).map(x => x.actor))];
    dur = 0;
    for (const a of actors) {
      const vt = take.tracks[a + '_video'], at = take.tracks[a + '_audio'];
      const lane = h('div', { class: 'lane' });
      const m = media[a] = { lane };
      if (vt && vt.proxy) {
        m.v = h('video', { src: '/media/' + take.id + '/' + vt.proxy, preload: 'auto', playsinline: true, muted: true });
        m.v.muted = true;
        m.voff = vt.offset;
        lane.append(m.v);
        dur = Math.max(dur, vt.offset + (vt.seconds || 0));
      } else lane.append(h('div', { style: 'padding:2rem;color:var(--rec)' }, a + ': no usable camera track'));
      if (at && at.proxy) {
        m.a = h('audio', { src: '/media/' + take.id + '/' + at.proxy, preload: 'auto' });
        m.aoff = at.offset;
        lane.append(m.a);
        dur = Math.max(dur, at.offset + (at.seconds || 0));
      }
      lane.append(h('span', { class: 'who' }, a + ' · ' + [vt && 'camera ' + vt.status, at && 'mic ' + at.status].filter(Boolean).join(' · ')));
      lanes.append(lane);
    }
    dur = Math.max(dur, 0.5);
    $('#pos').max = String(Math.round(dur * FPS));
    drawMarks();
    seek(0);
  }

  function drawMarks() {
    const sc = $('#scrub');
    sc.querySelectorAll('.mark,.sel').forEach(e => e.remove());
    for (const ev of take.events.filter(e => e.type === 'cue' || e.type === 'cut' || e.type === 'drop')) {
      if (ev.at < 0 || ev.at > dur) continue;
      const label = ev.type === 'cue' ? (ev.action === 'countdown' ? 'action' : 'cue ' + (ev.cue + 1)) : ev.type;
      sc.append(h('div', { class: 'mark', style: 'left:' + (100 * ev.at / dur) + '%' }, h('span', {}, label)));
    }
    if (mark.in != null && mark.out != null) sc.append(h('div', { class: 'sel', style: 'left:' + (100 * mark.in / dur) + '%;width:' + (100 * (mark.out - mark.in) / dur) + '%' }));
  }

  // ---- one master clock drives every lane
  function place(el, off, time, tight) {
    if (!el) return;
    const want = time - off;
    if (want < 0 || (el.duration && want > el.duration)) { if (!el.paused) el.pause(); return; }
    if (tight || Math.abs(el.currentTime - want) > 0.08) el.currentTime = want;
    if (playing && el.paused && !el._silent) el.play().catch(() => {});
  }
  function seek(time) {
    t = Math.max(0, Math.min(dur, time));
    for (const m of Object.values(media)) { place(m.v, m.voff, t, true); place(m.a, m.aoff, t, true); }
    $('#pos').value = String(Math.round(t * FPS));
    $('#tc').textContent = fmt(t) + ' · f' + Math.round(t * FPS);
  }
  let last = 0;
  function frame(ts) {
    if (!playing) return;
    if (last) t += (ts - last) / 1000;
    last = ts;
    if (rangeStop != null && t >= rangeStop) { pause(); seek(rangeStop); return; }
    if (t >= dur) { pause(); return; }
    for (const m of Object.values(media)) { place(m.v, m.voff, t); place(m.a, m.aoff, t); }
    $('#pos').value = String(Math.round(t * FPS));
    $('#tc').textContent = fmt(t) + ' · f' + Math.round(t * FPS);
    requestAnimationFrame(frame);
  }
  function play() { playing = true; last = 0; $('#play').textContent = 'Pause'; requestAnimationFrame(frame); }
  function pause() {
    playing = false; rangeStop = null; $('#play').textContent = 'Play';
    for (const m of Object.values(media)) { if (m.v) m.v.pause(); if (m.a) { m.a.pause(); m.a._silent = false; m.a.volume = 1; } }
  }
  $('#play').onclick = () => (playing ? pause() : play());
  $('#pos').oninput = () => { pause(); seek(+$('#pos').value / FPS); };
  const step = n => { pause(); seek(Math.round(t * FPS + n) / FPS); };
  $('#back1').onclick = () => step(-1); $('#fwd1').onclick = () => step(1);
  $('#back10').onclick = () => step(-10); $('#fwd10').onclick = () => step(10);
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'j') step(-1); else if (e.key === 'l') step(1);
    else if (e.key === 'i') $('#markIn').click(); else if (e.key === 'o') $('#markOut').click();
    else if (e.key === ' ') { e.preventDefault(); $('#play').click(); }
  });

  const showInOut = () => { $('#inout').textContent = 'in ' + fmt(mark.in) + ' · out ' + fmt(mark.out) + (mark.in != null && mark.out != null ? ' · ' + Math.round((mark.out - mark.in) * FPS) + ' frames' : ''); drawMarks(); };
  $('#markIn').onclick = () => { mark.in = Math.round(t * FPS) / FPS; if (mark.out != null && mark.out <= mark.in) mark.out = null; showInOut(); };
  $('#markOut').onclick = () => { mark.out = Math.round(t * FPS) / FPS; showInOut(); };

  // preview: the selected actor's picture from in to out, with only the OTHER actor's line audible
  $('#preview').onclick = () => {
    if (mark.in == null || mark.out == null) { $('#selMsg').textContent = 'Mark in and out first.'; return; }
    const who = $('#selActor').value;
    for (const [a, m] of Object.entries(media)) if (m.a) { m.a._silent = a === who; m.a.volume = a === who ? 0 : 1; }
    seek(mark.in); rangeStop = mark.out; play();
  };

  $('#save').onclick = async () => {
    try {
      const r = await api('/api/selection', { take: take.id, actor: $('#selActor').value, cue: $('#selCue').value || null, shot: $('#selShot').value,
        in: mark.in, out: mark.out, note: $('#selNote').value });
      $('#selMsg').textContent = 'Saved ' + r.selection.id + ' (source ' + r.selection.source_range.file + ' ' + fmt(r.selection.source_range.in) + ' to ' + fmt(r.selection.source_range.out) + '). Approve it to process.';
      drawSelections();
    } catch (e) { $('#selMsg').textContent = e.message; }
  };

  async function act(path, body) {
    try { await api(path, body); } catch (e) { alert(e.message); }
    drawSelections(); drawJobs();
  }

  async function drawSelections() {
    const r = await api('/api/selections');
    const byShot = {};
    for (const s of r.selections) (byShot[s.shot] = byShot[s.shot] || []).push(s);
    const box = $('#selections');
    box.replaceChildren();
    for (const [shot, list] of Object.entries(byShot)) {
      const rx = (r.reactions.shots || {})[shot] || { items: {} };
      box.append(h('h2', {}, 'Shot ' + shot + (rx.active ? ' · active ' + rx.active : ' · scratch performance')));
      box.append(h('table', {}, h('tr', {}, h('th', {}, 'Selection'), h('th', {}, 'Range'), h('th', {}, 'Status'), h('th', {}, 'Actions')),
        ...list.map(s => h('tr', {},
          h('td', {}, h('div', { class: 'code' }, s.id), s.actor + ' · ' + s.take + (s.cue ? ' · ' + s.cue : ''), h('div', { class: 'muted' }, 'consent: ' + Object.entries(s.consent_scope).filter(([, v]) => v).map(([k]) => k).join(', '))),
          h('td', {}, fmt(s.in) + '–' + fmt(s.out), h('div', { class: 'muted' }, 'source ' + s.source_range.file + ' @ ' + s.source_range.in + '–' + s.source_range.out + ' s')),
          h('td', {}, h('span', { class: 'pill ' + (s.status === 'approved' ? 'ok' : 'warn') }, s.status), rx.items[s.id] ? h('div', {}, rx.active === s.id ? 'on timeline (active)' : 'on timeline (compare, muted)') : ''),
          h('td', { class: 'row' },
            h('button', { onclick: () => { mark.in = s.in; mark.out = s.out; $('#selActor').value = s.actor; showInOut(); $('#preview').click(); } }, 'Preview'),
            s.status !== 'approved' ? h('button', { onclick: () => act('/api/selection/status', { id: s.id, status: 'approved' }) }, 'Approve') : '',
            s.status === 'approved' ? h('button', { onclick: () => act('/api/process', { selection: s.id }) }, 'Process face') : '',
            h('button', { onclick: () => act('/api/reaction', { selection: s.id, op: 'apply' }) }, 'Apply'),
            h('button', { onclick: () => act('/api/reaction', { selection: s.id, op: 'compare' }) }, 'Compare'),
            rx.items[s.id] ? h('button', { onclick: () => act('/api/reaction', { selection: s.id, op: 'remove' }) }, 'Remove') : '')))));
      box.append(h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => act('/api/rerender', { shot }) }, 'Rerender shot ' + shot + ' only')));
    }
    if (!box.children.length) box.append(h('p', { class: 'muted' }, 'No selections yet.'));
  }

  async function drawJobs() {
    const r = await api('/api/jobs');
    $('#jobs').replaceChildren(h('table', {}, h('tr', {}, h('th', {}, 'Job'), h('th', {}, 'Ran on'), h('th', {}, 'Status'), h('th', {}, 'Result')),
      ...r.jobs.slice().reverse().map(j => h('tr', {},
        h('td', {}, h('div', { class: 'code' }, j.id), j.kind + ' ' + JSON.stringify(j.args)),
        h('td', {}, j.device + ' · ' + j.worker),
        h('td', {}, h('span', { class: 'pill ' + (j.status === 'done' ? 'ok' : j.status === 'failed' ? 'bad' : 'warn') }, j.status), j.seconds ? ' ' + j.seconds + ' s' : ''),
        h('td', { class: 'code' }, j.error || (j.result ? JSON.stringify(j.result) : ''))))));
    if (r.jobs.some(j => j.status === 'queued' || j.status === 'running')) setTimeout(() => { drawJobs(); drawSelections(); }, 3000);
  }

  await loadTakes();
  drawSelections(); drawJobs();
})().catch(e => { document.body.prepend(Room.h('p', { class: 'panel' }, 'Review could not start: ' + e.message)); });
