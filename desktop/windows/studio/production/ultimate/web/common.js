/* Ultimate Studio room: shared client helpers (session clock, long poll, peer mesh). No third-party code. */
'use strict';

const Room = (() => {
  const $ = (sel, el) => (el || document).querySelector(sel);
  const h = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  };

  async function api(path, body, opts) {
    const init = body === undefined ? { method: 'GET' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(path, Object.assign(init, opts || {}));
    let j = null;
    try { j = await r.json(); } catch (_) { /* empty */ }
    if (!r.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j;
  }

  // ---- session clock: the room's single timebase for cues, countdowns and every recorded track
  let offset = 0;
  async function syncClock() {
    let best = null;
    for (let i = 0; i < 7; i++) {
      const a = performance.now();
      const { t } = await api('/api/clock');
      const b = performance.now();
      if (!best || b - a < best.rtt) best = { rtt: b - a, off: t - (a + b) / 2 };
    }
    offset = best.off;
    return best;
  }
  const now = () => performance.now() + offset;

  // ---- long poll
  function poller(pid, onUpdate, onSignal, onLost) {
    let since = 0, stopped = false, fails = 0;
    (async function loop() {
      while (!stopped) {
        try {
          const r = await api('/api/poll?pid=' + encodeURIComponent(pid) + '&since=' + since);
          fails = 0;
          since = Math.max(since, r.state.seq);
          for (const s of r.signals) await onSignal(s.from, s.data);
          onUpdate(r.state);
        } catch (e) {
          fails++;
          if (onLost) onLost(e, fails);
          await new Promise(res => setTimeout(res, Math.min(4000, 500 * fails)));
        }
      }
    })();
    return { stop() { stopped = true; } };
  }

  // ---- peer mesh on the local network (no STUN/TURN: the room is offline by design)
  function mesh(pid, getLocalStream, onRemote, onGone) {
    const peers = new Map();
    const send = (to, data) => api('/api/signal', { pid, to, data }).catch(() => {});
    function make(other) {
      const pc = new RTCPeerConnection({ iceServers: [] });
      const rec = { pc, other, remote: new MediaStream(), pending: [] };
      pc.onicecandidate = e => { if (e.candidate) send(other, { type: 'ice', candidate: e.candidate }); };
      pc.ontrack = e => { rec.remote.addTrack(e.track); onRemote(other, rec.remote); };
      pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') { close(other); } };
      const ls = getLocalStream();
      if (ls) for (const t of ls.getTracks()) pc.addTrack(t, ls);
      peers.set(other, rec);
      return rec;
    }
    function close(other) {
      const r = peers.get(other);
      if (!r) return;
      try { r.pc.close(); } catch (_) { /* gone */ }
      peers.delete(other);
      onGone(other);
    }
    async function offer(other) {
      const r = make(other);
      if (!getLocalStream()) { r.pc.addTransceiver('video', { direction: 'recvonly' }); r.pc.addTransceiver('audio', { direction: 'recvonly' }); }
      await r.pc.setLocalDescription(await r.pc.createOffer());
      send(other, { type: 'offer', sdp: r.pc.localDescription });
    }
    return {
      sync(participants) {
        const live = new Set(participants.filter(p => p.online && p.pid !== pid).map(p => p.pid));
        for (const other of [...peers.keys()]) if (!live.has(other)) close(other);
        for (const other of live) if (!peers.has(other) && pid < other) offer(other);
      },
      async signal(from, data) {
        if (from === 'room') return;
        let r = peers.get(from);
        if (data.type === 'offer') {
          if (r) close(from);
          r = make(from);
          await r.pc.setRemoteDescription(data.sdp);
          await r.pc.setLocalDescription(await r.pc.createAnswer());
          send(from, { type: 'answer', sdp: r.pc.localDescription });
          for (const c of r.pending) await r.pc.addIceCandidate(c).catch(() => {});
          r.pending = [];
        } else if (data.type === 'answer' && r) {
          await r.pc.setRemoteDescription(data.sdp);
          for (const c of r.pending) await r.pc.addIceCandidate(c).catch(() => {});
          r.pending = [];
        } else if (data.type === 'ice' && r) {
          if (r.pc.remoteDescription) await r.pc.addIceCandidate(data.candidate).catch(() => {});
          else r.pending.push(data.candidate);
        }
      },
      renew() { for (const other of [...peers.keys()]) close(other); },
    };
  }

  const fmt = s => {
    if (s == null || isNaN(s)) return '--';
    const m = Math.floor(s / 60), r = s - m * 60;
    return m + ':' + r.toFixed(2).padStart(5, '0');
  };

  return { $, h, api, syncClock, now, poller, mesh, fmt };
})();
