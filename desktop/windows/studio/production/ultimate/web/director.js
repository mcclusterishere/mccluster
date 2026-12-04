/* Director (this PC only): invites, live view of both actors, cue control, countdown, arming and cutting takes. */
'use strict';
(async () => {
  const { $, h, api } = Room;
  const info = await api('/api/info');
  await Room.syncClock();
  const j = await api('/api/join', { role: 'director' });
  const pid = j.pid, script = j.script;
  const streams = new Map();

  $('#netinfo').textContent = 'Phones must be on the same Wi-Fi as ' + info.device + '. The first visit shows a certificate warning because the room uses its own certificate on this PC; its SHA-256 fingerprint starts ' + info.fingerprint.slice(0, 23) + '.';
  const links = $('#links');
  const addLink = (actor, urls) => links.append(h('div', { class: 'panel', style: 'margin:.4rem 0' }, h('strong', {}, actor), ...urls.map(u => h('div', { class: 'code' }, u, ' ', h('button', { onclick: () => navigator.clipboard && navigator.clipboard.writeText(u) }, 'Copy')))));
  for (const c of info.cast) $('#invite').append(h('button', { onclick: async () => { const r = await api('/api/invite', { actor: c.id }); addLink(c.name, r.urls); } }, 'Invite ' + c.name));

  $('#script').replaceChildren(...script.map(c => h('div', { class: 'cue ' + c.kind, 'data-i': c.i, onclick: () => api('/api/cue', { action: 'goto', index: c.i }) },
    c.kind === 'line' ? [h('span', { class: 'spk' }, (c.name || c.speaker).toUpperCase() + '  ·  ' + c.shot), c.text] : [h('span', { class: 'spk' }, c.shot), h('em', {}, c.text)])));
  for (const a of ['prev', 'next', 'countdown', 'pause', 'resume', 'restart']) $('#' + a).onclick = () => api('/api/cue', { action: a }).catch(e => alert(e.message));
  $('#arm').onclick = () => api('/api/take/arm', {}).catch(e => alert(e.message));
  $('#cut').onclick = () => api('/api/take/cut', {}).catch(e => alert(e.message));

  const mesh = Room.mesh(pid, () => null, (other, stream) => { streams.set(other, stream); drawTiles(); }, other => { streams.delete(other); drawTiles(); });
  let state = null, lastCue = -1;

  function drawTiles() {
    if (!state) return;
    const actors = state.participants.filter(p => p.role === 'actor');
    $('#nobody').classList.toggle('hidden', actors.length > 0);
    const box = $('#tiles');
    for (const p of actors) {
      let tile = box.querySelector('[data-pid="' + p.pid + '"]');
      if (!tile) {
        tile = h('div', { 'data-pid': p.pid }, h('div', { class: 'stage' }, h('video', { autoplay: true, playsinline: true }), h('span', { class: 'who' })), h('div', { class: 'small status' }));
        box.append(tile);
      }
      const v = tile.querySelector('video');
      const s = streams.get(p.pid);
      if (s && v.srcObject !== s) v.srcObject = s;
      tile.querySelector('.who').textContent = (p.name || p.actor) + ' · ' + p.actor;
      const c = p.consent;
      tile.querySelector('.status').replaceChildren(
        h('span', { class: 'pill ' + (p.online ? 'ok' : 'bad') }, p.online ? 'online' : 'dropped'), ' ',
        h('span', { class: 'pill ' + (c ? 'ok' : 'warn') }, c ? 'consented: ' + Object.entries(c.scope).filter(([, v]) => v).map(([k]) => k.replace('_', ' ')).join(', ') : 'no consent yet'), ' ',
        p.recording.length ? h('span', { class: 'pill bad' }, 'REC ' + p.recording.join(' + ')) : '');
    }
    for (const tile of [...box.children]) if (!actors.find(p => p.pid === tile.dataset.pid)) tile.remove();
  }

  async function drawTakes() {
    const r = await api('/api/takes');
    $('#takes').replaceChildren(...r.takes.slice().reverse().map(t => h('div', { class: 'panel', style: 'margin:.4rem 0' },
      h('strong', {}, t.id), ' ', h('span', { class: 'pill ' + (t.state === 'complete' ? 'ok' : t.state === 'incomplete' ? 'bad' : 'warn') }, t.state),
      t.incomplete_reasons.length ? h('ul', {}, ...t.incomplete_reasons.map(x => h('li', {}, x))) : '',
      h('div', {}, Object.values(t.tracks).map(tr => tr.actor + ' ' + (tr.track === 'video' ? 'camera' : 'mic') + ': ' + tr.status).join(' · ')),
      h('a', { href: '/review#' + t.id }, 'Review'))));
  }

  Room.poller(pid, s => {
    state = s;
    $('#net').textContent = 'live'; $('#net').className = 'pill ok';
    if (s.cue !== lastCue) {
      lastCue = s.cue;
      document.querySelectorAll('#script .cue').forEach(el => el.classList.toggle('now', +el.dataset.i === s.cue));
      const cur = document.querySelector('#script .cue.now'); if (cur) cur.scrollIntoView({ block: 'nearest' });
    }
    const recs = s.participants.filter(p => p.recording.length);
    $('#recbar').textContent = recs.length ? 'Recording now: ' + recs.map(p => (p.name || p.actor) + ' (' + p.recording.map(t => t === 'video' ? 'camera' : 'mic').join(', ') + ')').join(' and ') : '';
    $('#recbar').classList.toggle('hidden', !recs.length);
    $('#takeState').textContent = s.take ? 'Take ' + s.take.id + ': ' + s.take.state + (s.paused ? ' · paused' : '') : 'No take armed.' + (s.paused ? ' Paused.' : '');
    $('#arm').disabled = !!(s.take && (s.take.state === 'armed' || s.take.state === 'rolling'));
    $('#cut').disabled = !(s.take && (s.take.state === 'armed' || s.take.state === 'rolling'));
    mesh.sync(s.participants);
    drawTiles();
    drawTakes().catch(() => {});
  }, (from, data) => mesh.signal(from, data), () => { $('#net').textContent = 'reconnecting'; $('#net').className = 'pill warn'; });
})().catch(e => { document.body.prepend(Room.h('p', { class: 'panel' }, 'The director room could not start: ' + e.message)); });
