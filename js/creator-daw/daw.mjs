/* Creator Studio DAW: the interface. One component, mounted by the Floor 4 stations (/hq/station.html?id=…) and by
   Creator Studio (/creator.html?project=…), always over ONE private project read from and saved to the server
   (/v1/hq/studio/projects/<id>): the same tracks, clips, takes and mixer from every entrance.

   Views: record (an armed vocal track and an explicit Record button), arrange (draggable, trimmable, splittable
   clips on a snapped timeline), mixer (levels, pan, mute, solo, meters, EQ, compression; owned by the edit desk),
   patterns (step sequencer), piano roll, review (mix playback and timestamped notes), archive (versioned takes,
   sessions, stems and masters), brand (artwork and credits), setup (devices, monitoring, what this browser can do).

   Privacy: the microphone opens only when Record or Monitor is pressed. Takes need the project's recording consent,
   upload to the private take bucket and are never edited in place: clips only point at them. The person who recorded
   a take can withdraw consent here (the record view's take list). This browser holds a take's decoded audio only
   while the server still lists it as ready: playback and export ask the server first, a withdrawn take's audio is
   dropped at once (what was playing stops, an export rendered from it is discarded), and losing access to the
   project disposes everything private on this page. Contract: docs/design/equity-uprise-building/CREATOR-STUDIO-DAW.md. */
import * as S from "./session.mjs";
import { Engine, features, render, recordType } from "./engine.mjs";

const VIEWS = [["record", "Record"], ["arrange", "Arrange"], ["mixer", "Mixer"], ["patterns", "Patterns"], ["piano", "Piano roll"], ["review", "Review"], ["archive", "Archive"], ["brand", "Brand"], ["setup", "Setup"]];
const ROLES = ["artist", "featured", "producer", "writer", "engineer", "mixing", "mastering", "artwork", "other"];
const PITCHES = Array.from({ length: 24 }, (_, i) => 71 - i); /* B4 down to C3 */
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtTime = (sec) => { const s = Math.max(0, sec); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`; };
const bbt = (sess, beat) => { const bpb = S.beatsPerBar(sess); return `${Math.floor(beat / bpb) + 1}.${Math.floor(beat % bpb) + 1}`; };

async function sha256Hex(buf) {
  if (!globalThis.crypto || !crypto.subtle) return null;
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function mountDaw(root, { projectId, view = "record", views = null, api, context = "" }) {
  const base = `/v1/hq/studio/projects/${encodeURIComponent(projectId)}`;
  /* a station can lock the DAW to some views: the listening wall is playback only (owner decision 2026-11-29) */
  const allowed = VIEWS.filter(([v]) => !Array.isArray(views) || !views.length || views.includes(v));
  const canView = (v) => allowed.some(([x]) => x === v);
  const engine = new Engine();
  const buffers = new Map();
  const st = {
    view: canView(view) ? view : allowed[0][0],
    data: null, history: null, baseVersion: 0, dirty: false, playhead: 0, selected: null,
    pxPerBeat: 24, deviceId: "", monitoring: false, recording: null, lastTake: null, consent: false,
    exportUrl: null, exportInfo: null, exportTakes: null, reviewAsset: null, busy: "",
    /* gen counts privacy events (withdrawal, lost access, disposal): an async job that started before one never
       writes its result back */
    gen: 0, denied: false,
  };
  const sess = () => st.history.present;
  root.classList.add("daw");
  root.innerHTML = `<p class="daw-status" role="status">Opening the project…</p>`;
  const $ = (sel) => root.querySelector(sel);
  const say = (msg, tone = "") => { const n = $("[data-daw-status]"); if (n) { n.textContent = msg; n.className = "daw-status " + tone; } };
  let raf = null;

  /* ---------- privacy: what this browser may keep ---------- */
  const readyTakes = () => new Set((st.data ? st.data.takes : []).filter((t) => t.status === "ready").map((t) => t.id));
  const takesIn = (session) => new Set(session.clips.filter((c) => c.kind === "audio" && c.source.takeId).map((c) => c.source.takeId));
  function clearMedia(selector) {
    for (const a of root.querySelectorAll(selector)) { try { a.pause(); } catch (e) { /* not playing */ } a.removeAttribute("src"); try { a.load(); } catch (e) { /* detached */ } }
  }
  /* the site has one music player; the studio pauses it (and any other page audio) before it plays or records */
  function pauseOtherAudio() {
    try { if (globalThis.MCC_MUSIC && typeof globalThis.MCC_MUSIC.pause === "function") globalThis.MCC_MUSIC.pause(); } catch (e) { /* no player here */ }
    if (typeof document === "undefined") return;
    for (const el of document.querySelectorAll("audio, video")) if (!root.contains(el) && !el.paused) { try { el.pause(); } catch (e) { /* gone */ } }
  }
  /* Forget every take that is no longer ready: stop what is playing, drop its decoded audio and any export rendered
     from it, and empty the players that may hold one of its signed links. */
  function purgeTakes() {
    const keep = readyTakes();
    const gone = [...buffers.keys()].filter((k) => k.startsWith("take:") && !keep.has(k.slice(5)));
    const exportGone = st.exportTakes && [...st.exportTakes].some((id) => !keep.has(id));
    if (!gone.length && !exportGone) return 0;
    st.gen++;
    for (const k of gone) buffers.delete(k);
    if (engine.playing) { engine.stop(); st.playhead = engine.position(); }
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    clearMedia("[data-archive-audio]");
    if (exportGone) {
      clearMedia("[data-export-audio]");
      if (st.exportUrl) URL.revokeObjectURL(st.exportUrl);
      st.exportUrl = null; st.exportInfo = null; st.exportTakes = null;
    }
    return gone.length + (exportGone ? 1 : 0);
  }
  /* Lost access (signed out, revoked, project closed) or the page is going away: nothing private stays. */
  function dispose() {
    st.gen++;
    try { engine.stop(); } catch (e) { /* no context */ }
    if (engine.recorder && engine.recorder.state !== "inactive") { try { engine.recorder.stop(); } catch (e) { /* stopped */ } }
    engine.closeInput();
    st.monitoring = false; st.recording = null;
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    buffers.clear();
    clearMedia("audio, video");
    for (const u of [st.exportUrl, st.lastTake && st.lastTake.url]) if (u) URL.revokeObjectURL(u);
    st.exportUrl = null; st.exportInfo = null; st.exportTakes = null; st.lastTake = null;
    st.data = null; st.history = null;
  }
  function deniedView(r) {
    const d = (r.data && r.data.detail) || {};
    root.innerHTML = `<section class="daw-panel" data-daw-state="${esc(d.reason || d.state || "error")}"><h2>${r.status === 401 ? "Sign in to open this project" : r.status === 403 ? "No access to this project" : "The project could not be opened"}</h2>
        <p>${esc((r.data && r.data.error) || "")}</p>${d.account_id ? `<p>Give the project owner your account ID: <code>${esc(d.account_id)}</code></p>` : ""}</section>`;
  }
  function deny(r) { dispose(); st.denied = true; deniedView(r); }
  /* Ask the server who may hear what, before anything plays or is rendered. Keeps unsaved edits; refreshes the takes
     and files; a refusal of access disposes the page. */
  async function revalidate() {
    const g = st.gen;
    const r = await api(base);
    if (!st.data) return false;
    if (!r.ok) {
      if (r.status === 401 || r.status === 403 || r.status === 404) { deny(r); return false; }
      say("Could not confirm your access to this project, so nothing was played. Try again.", "err");
      return false;
    }
    st.data.takes = r.data.view.takes; st.data.assets = r.data.view.assets; st.data.role = r.data.view.role;
    purgeTakes();
    return true;
  }

  /* ---------- server ---------- */
  async function load(keepView = true) {
    const r = await api(base);
    if (!r.ok) {
      /* a denied reload never redraws what was shown before: the private view, its audio and links are disposed */
      if (st.data || r.status === 401 || r.status === 403) deny(r); else deniedView(r);
      return false;
    }
    st.denied = false;
    st.data = r.data.view;
    const raw = st.data.session ? st.data.session.data : null;
    st.history = new S.History(S.normalize(raw));
    st.baseVersion = st.data.session ? st.data.session.version : 0;
    st.dirty = false;
    if (!keepView) st.view = canView("record") ? "record" : allowed[0][0];
    purgeTakes();
    await loadBuffers();
    return Boolean(st.data);
  }
  async function fetchBuffer(key, path) {
    if (buffers.has(key)) return buffers.get(key);
    const g = st.gen;
    const [kind, id] = key.split(":");
    const r = await api(path, { method: "POST", body: {} });
    if (!r.ok) {
      /* the server says the take was withdrawn: forget it here too */
      if (kind === "take" && r.data && r.data.detail && r.data.detail.state === "withdrawn" && st.data) {
        const tk = st.data.takes.find((t) => t.id === id); if (tk) tk.status = "withdrawn";
        purgeTakes();
      }
      throw new Error(r.data.error || "Playback was refused");
    }
    const bytes = await (await fetch(r.data.url)).arrayBuffer();
    const buf = await engine.decode(bytes);
    /* never store audio that was withdrawn or lost while it downloaded */
    if (g !== st.gen || !st.data || (kind === "take" && !readyTakes().has(id))) throw new Error("This take is no longer available here.");
    buffers.set(key, buf);
    return buf;
  }
  async function loadBuffers() {
    const need = new Set();
    const ready = readyTakes();
    /* a take the server no longer lists as ready is never asked for: its clips stay silent */
    for (const c of sess().clips) if (c.kind === "audio") { if (c.source.takeId) { if (ready.has(c.source.takeId)) need.add(`take:${c.source.takeId}`); } else need.add(`asset:${c.source.assetId}`); }
    const jobs = [...need].filter((k) => !buffers.has(k)).map((k) => {
      const [kind, id] = k.split(":");
      return fetchBuffer(k, `${base}/${kind === "take" ? "takes" : "assets"}/${id}/play`).catch(() => null);
    });
    if (jobs.length) { try { await engine.ensure(); } catch (e) { return; } await Promise.all(jobs); }
  }
  async function upload(kind, blob, meta) {
    const created = await api(kind === "take" ? `${base}/takes` : `${base}/assets`, { method: "POST", body: { ...meta, content_type: blob.type, byte_size: blob.size } });
    if (!created.ok) throw new Error(created.data.error || "The server refused the upload");
    const put = await fetch(created.data.upload.url, { method: "PUT", headers: { "content-type": created.data.upload.content_type, "x-upsert": "false" }, body: blob });
    if (!put.ok) throw new Error("The upload did not finish; try again");
    const id = kind === "take" ? created.data.take.id : created.data.asset.id;
    const sha = kind === "take" ? null : await sha256Hex(await blob.arrayBuffer());
    const fin = await api(kind === "take" ? `${base}/takes/${id}/finalize` : `${base}/assets/${id}/finalize`, { method: "POST", body: sha ? { sha256: sha } : {} });
    if (!fin.ok) throw new Error(fin.data.error || "The upload could not be finished");
    return { id, version: created.data.asset ? created.data.asset.version : null };
  }
  async function save(note) {
    st.busy = "save"; draw();
    const r = await api(`${base}/session`, { method: "POST", body: { base_version: st.baseVersion, session: sess(), note: note || undefined } });
    st.busy = "";
    if (!r.ok) {
      if (r.data.detail && r.data.detail.state === "stale_session") { draw(); return say(`Saved elsewhere as version ${r.data.detail.latest_version}. Reload to get it; your unsaved edits stay here until you do.`, "err"); }
      draw(); return say(r.data.error || "Save failed.", "err");
    }
    st.baseVersion = r.data.version; st.dirty = false;
    const fresh = await api(base); if (fresh.ok) { st.data = fresh.data.view; }
    draw(); say(`Saved as version ${r.data.version}.`, "ok");
  }

  /* ---------- edits with history ---------- */
  function commit(next, msg) { st.history.push(next); st.dirty = true; engine.apply(sess()); draw(); if (msg) say(msg, "ok"); }
  function undo() { st.history.undo(); st.dirty = true; engine.apply(sess()); draw(); say("Undone."); }
  function redo() { st.history.redo(); st.dirty = true; engine.apply(sess()); draw(); say("Redone."); }
  const armedTrack = () => sess().tracks.find((t) => t.armed && t.kind === "audio") || sess().tracks.find((t) => t.kind === "audio");
  const beatTrack = () => sess().tracks.find((t) => t.kind === "beat");

  /* ---------- transport ---------- */
  async function play() {
    pauseOtherAudio();
    if (!(await revalidate())) { if (st.data) draw(); return; }
    const g = st.gen;
    try { await loadBuffers(); if (g !== st.gen || !st.data) return; await engine.play(sess(), buffers, st.playhead); } catch (e) { return say(e.message, "err"); }
    tick(); drawTransport();
  }
  function stop() { engine.stop(); st.playhead = engine.position(); cancelAnimationFrame(raf); raf = null; draw(); }
  function tick() {
    if (!st.data) { raf = null; return; }
    const pos = engine.position();
    const p = $("[data-pos]"); if (p) p.textContent = `${bbt(sess(), pos)} · ${fmtTime(S.beatsToSec(sess(), pos))}`;
    const line = $("[data-playline]"); if (line) line.style.transform = `translateX(${pos * st.pxPerBeat}px)`;
    for (const m of root.querySelectorAll("[data-meter]")) {
      const lvl = Math.min(1, engine.level(m.dataset.meter) * 3);
      m.style.setProperty("--lvl", lvl.toFixed(3)); m.dataset.peak = lvl > 0.95 ? "1" : "0";
    }
    if (engine.playing && S.sessionEndBeat(sess()) > 0 && pos > S.sessionEndBeat(sess()) + 4 && !st.recording) { stop(); return; }
    raf = requestAnimationFrame(tick);
  }

  /* ---------- recording: explicit, consented, never automatic ---------- */
  async function record() {
    if (!st.consent) return say("Tick the recording consent first.", "err");
    const f = features();
    if (!f.microphone || !f.recorder) return say("This browser or device cannot record audio here. Open the project on a phone or desktop browser that supports recording.", "err");
    const t = armedTrack(); if (!t) return say("Arm an audio track first.", "err");
    pauseOtherAudio();
    if (!(await revalidate())) { if (st.data) draw(); return; }
    try {
      await engine.ensure();
      const at = st.playhead;
      if (sess().countInBars) { say(`Count-in: ${sess().countInBars} bar${sess().countInBars > 1 ? "s" : ""}…`); }
      await loadBuffers();
      await engine.countIn(sess(), sess().countInBars);
      const rec = await engine.startRecording(st.deviceId || undefined);
      await engine.play(sess(), buffers, at);
      st.recording = { rec, at, trackId: t.id };
      tick(); draw(); say(`Recording into ${t.name} from bar ${bbt(sess(), at)}. Press Stop when you are done.`);
    } catch (e) { st.recording = null; engine.closeInput(); draw(); say(e && e.name === "NotAllowedError" ? "Microphone access was not allowed, so nothing was recorded." : (e.message || "Recording could not start."), "err"); }
  }
  async function stopRecording() {
    const r = st.recording; if (!r) return;
    const { blob, durationMs } = await r.rec.stop();
    engine.stop(); cancelAnimationFrame(raf); raf = null;
    st.recording = null;
    st.lastTake = { blob, durationMs, at: r.at, trackId: r.trackId, url: URL.createObjectURL(blob) };
    st.playhead = r.at;
    draw(); say(`Recorded ${(durationMs / 1000).toFixed(1)} s. Listen back, then keep it or record again.`);
  }
  async function keepTake() {
    const lt = st.lastTake; if (!lt) return;
    st.busy = "take"; draw(); say("Saving the take to the project…");
    try {
      const n = st.data.takes.length + 1;
      const label = `Vocal take ${n}`;
      const { id } = await upload("take", lt.blob, { label, duration_ms: Math.min(600000, Math.round(lt.durationMs)), consent: { accepted: true, version: st.data.consent.version, sha256: st.data.consent.sha256 } });
      const buf = await engine.decode(await lt.blob.arrayBuffer());
      if (!st.data) return;
      buffers.set(`take:${id}`, buf);
      let s0 = sess();
      /* keep earlier takes playable: a take that would overlap one already on the track goes on its own track */
      let trackId = lt.trackId;
      const startBeat = lt.at;
      const endBeat = startBeat + S.secToBeats(s0, buf.duration);
      const clash = s0.clips.some((c) => c.trackId === trackId && c.startBeat < endBeat && S.clipEndBeat(s0, c) > startBeat);
      if (clash) { const tr = S.track("audio", label, { role: "vocal" }); s0 = { ...JSON.parse(JSON.stringify(s0)), tracks: [...s0.tracks, tr] }; trackId = tr.id; }
      const { session } = S.addAudioClip(s0, { trackId, startBeat, source: { takeId: id }, durationSec: buf.duration, name: label });
      st.data.takes.push({ id, label, status: "ready", mine: true, duration_ms: Math.round(buf.duration * 1000), created_at: new Date().toISOString() });
      URL.revokeObjectURL(lt.url); st.lastTake = null; st.busy = "";
      commit(session, `${label} saved and placed${clash ? " on its own track" : ""}. Save the project to keep the arrangement.`);
    } catch (e) { st.busy = ""; draw(); say(e.message, "err"); }
  }
  function retryTake() { if (st.lastTake) URL.revokeObjectURL(st.lastTake.url); st.lastTake = null; draw(); say("Discarded. Press Record for another take."); }

  /* ---------- import a beat ---------- */
  async function importBeat(file) {
    if (!file) return;
    if (!/^audio\//.test(file.type) && !/\.(wav|mp3|m4a|ogg|webm)$/i.test(file.name)) return say("Choose an audio file (WAV, MP3, M4A, Ogg or WebM).", "err");
    st.busy = "beat"; draw(); say(`Importing ${file.name}…`);
    try {
      const buf = await engine.decode(await file.arrayBuffer());
      const blob = file.type ? file : new Blob([file], { type: "audio/wav" });
      const { id, version } = await upload("asset", blob, { kind: "beat", label: file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 120) || "Beat", duration_ms: Math.round(buf.duration * 1000) });
      buffers.set(`asset:${id}`, buf);
      let t = beatTrack(); let s0 = sess();
      if (!t) { t = S.track("beat", "Beat"); s0 = { ...JSON.parse(JSON.stringify(s0)), tracks: [t, ...s0.tracks] }; }
      const { session } = S.addAudioClip(s0, { trackId: t.id, startBeat: 0, source: { assetId: id }, durationSec: buf.duration, name: file.name.slice(0, 60) });
      st.busy = "";
      const r = await api(base); if (r.ok) st.data.assets = r.data.view.assets;
      commit(session, `Beat imported (version ${version}) and placed at bar 1.`);
    } catch (e) { st.busy = ""; draw(); say(e.message || "That file could not be imported.", "err"); }
  }

  /* ---------- export a stereo WAV ---------- */
  async function exportWav() {
    if (!(await revalidate())) { if (st.data) draw(); return; }
    st.busy = "export"; draw(); say("Rendering the mix…");
    const g = st.gen;
    try {
      await loadBuffers();
      if (g !== st.gen || !st.data) throw new Error("A take was withdrawn while the mix was prepared; export again.");
      const used = new Set([...takesIn(sess())].filter((id) => buffers.has(`take:${id}`)));
      const out = await render(sess(), buffers);
      /* ask again after rendering: a take withdrawn meanwhile never leaves this browser inside a master */
      if (!(await revalidate()) || g !== st.gen) throw new Error("A take was withdrawn while the mix rendered; nothing was exported. Export again.");
      if ([...used].some((id) => !readyTakes().has(id))) throw new Error("A take in this mix was withdrawn; nothing was exported.");
      const wav = S.encodeWav(out.getChannelData(0), out.getChannelData(1), out.sampleRate);
      const blob = new Blob([wav], { type: "audio/wav" });
      if (st.exportUrl) URL.revokeObjectURL(st.exportUrl);
      st.exportUrl = URL.createObjectURL(blob);
      st.exportTakes = used;
      const { id, version } = await upload("asset", blob, { kind: "master", label: `${st.data.project.title} mix`.slice(0, 120), duration_ms: Math.round(out.duration * 1000), session_version: st.baseVersion || undefined, source_take_ids: [...used] });
      st.exportInfo = { id, version, seconds: out.duration, bytes: blob.size };
      const r = await api(base); if (r.ok) st.data.assets = r.data.view.assets;
      st.busy = ""; draw(); say(`Exported a ${out.duration.toFixed(1)} s stereo WAV, saved to the archive as master version ${version}.`, "ok");
    } catch (e) { st.busy = ""; if (!st.data) return; draw(); say(e.message || "Export failed.", "err"); }
  }

  /* ---------- views ---------- */
  function transport() {
    const s = sess();
    const playing = engine.playing;
    return `<div class="daw-transport" role="toolbar" aria-label="Transport">
      <button class="dbtn" type="button" data-act="home" aria-label="Back to the start">⏮</button>
      <button class="dbtn primary" type="button" data-act="${playing ? "stop" : "play"}" ${st.recording ? "disabled" : ""}>${playing ? "Stop" : "Play"}</button>
      <span class="daw-pos mono" data-pos>${bbt(s, st.playhead)} · ${fmtTime(S.beatsToSec(s, st.playhead))}</span>
      <label class="daw-mini">BPM<input type="number" min="40" max="240" step="1" value="${s.tempo}" data-set="tempo"></label>
      <label class="daw-mini check"><input type="checkbox" data-set="metronome" ${s.metronome ? "checked" : ""}> Metronome</label>
      <label class="daw-mini">Count-in<select data-set="countInBars">${[0, 1, 2].map((n) => `<option value="${n}" ${s.countInBars === n ? "selected" : ""}>${n ? `${n} bar${n > 1 ? "s" : ""}` : "off"}</option>`).join("")}</select></label>
      <label class="daw-mini">Snap<select data-set="snap">${Object.keys(S.SNAPS).map((k) => `<option ${s.snap === k ? "selected" : ""}>${k}</option>`).join("")}</select></label>
      <span class="daw-spacer"></span>
      <button class="dbtn" type="button" data-act="undo" ${st.history.canUndo ? "" : "disabled"} aria-label="Undo">Undo</button>
      <button class="dbtn" type="button" data-act="redo" ${st.history.canRedo ? "" : "disabled"} aria-label="Redo">Redo</button>
      <button class="dbtn ${st.dirty ? "primary" : ""}" type="button" data-act="save" ${st.busy ? "disabled" : ""}>${st.dirty ? "Save" : `Saved v${st.baseVersion}`}</button>
    </div>`;
  }
  function drawTransport() { const t = $(".daw-transport"); if (t) t.outerHTML = transport(); }
  function featureNotice() {
    const f = features();
    const missing = [];
    if (!f.audio) missing.push("playback (Web Audio)");
    if (!f.microphone || !f.recorder) missing.push("recording");
    if (!f.offline) missing.push("WAV export");
    return missing.length ? `<div class="daw-notice" data-feature-missing="${esc(missing.join(","))}">This browser or device lacks ${esc(missing.join(", "))}. Everything else still works here.</div>` : "";
  }

  function vRecord() {
    const s = sess(); const t = armedTrack(); const f = features();
    const rec = st.recording; const lt = st.lastTake;
    return `<section class="daw-panel daw-record" aria-labelledby="rec-h">
      <h2 id="rec-h">Record vocals</h2>
      <div class="daw-armed" data-armed-track="${esc(t ? t.id : "")}"><span class="daw-armdot" aria-hidden="true"></span><b>${esc(t ? t.name : "No audio track")}</b> is armed · from bar ${bbt(s, st.playhead)}</div>
      <div class="daw-consent">${esc(st.data.consent.statement)}</div>
      <label class="check"><input type="checkbox" data-consent ${st.consent ? "checked" : ""}> I consent to recording takes in this private project.</label>
      <div class="daw-rec-row">
        ${rec ? `<button class="dbtn record live" type="button" data-act="stoprec">■ Stop recording</button>`
              : `<button class="dbtn record" type="button" data-act="record" ${!st.consent || !f.microphone || !f.recorder || lt || st.busy ? "disabled" : ""}>● Record</button>`}
        <button class="dbtn" type="button" data-act="monitor" aria-pressed="${st.monitoring}" ${f.microphone ? "" : "disabled"}>${st.monitoring ? "Monitoring on" : "Monitor input"}</button>
      </div>
      <p class="daw-hint">Use headphones when monitoring or recording over the beat. The microphone opens only when you press Record or Monitor${recordType() ? "" : "; this browser has no supported recording format"}.</p>
      ${lt ? `<div class="daw-take-preview" data-take-preview><audio controls src="${esc(lt.url)}"></audio>
        <div class="daw-rec-row"><button class="dbtn primary" type="button" data-act="keep" ${st.busy ? "disabled" : ""}>Keep take</button><button class="dbtn" type="button" data-act="retry">Retry</button></div></div>` : ""}
      <div class="daw-rec-row"><label class="dbtn file">Import a beat<input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg" data-import hidden></label></div>
    </section>
    <section class="daw-panel" aria-labelledby="takes-h"><h2 id="takes-h" data-takes-heading tabindex="-1">Takes in this project</h2>
      <ul class="daw-list" data-takes>${st.data.takes.length ? st.data.takes.map((tk) => `<li data-take="${esc(tk.id)}" data-status="${esc(tk.status)}"><b>${esc(tk.label)}</b><span class="mono">${((tk.duration_ms || 0) / 1000).toFixed(1)} s${tk.mine ? " · yours" : ""}${tk.status === "withdrawn" ? " · withdrawn" : ""}</span>
        ${tk.status === "ready" ? `<button class="dbtn" type="button" data-place-take="${esc(tk.id)}">Place at playhead</button>` : ""}
        ${tk.mine && tk.status === "ready" ? releaseControls(tk) : ""}
        ${tk.mine && tk.status === "ready" ? `<button class="dbtn" type="button" data-withdraw-ask="${esc(tk.id)}" aria-expanded="false">Withdraw consent</button>
        <div class="daw-withdraw" data-withdraw-panel="${esc(tk.id)}" hidden>
          <p>Withdrawing is final. The take is kept on record but never played again, by anyone; clips that use it go silent.</p>
          <label class="daw-mini">Reason (optional)<input data-withdraw-reason maxlength="400"></label>
          <div class="daw-rec-row"><button class="dbtn danger" type="button" data-withdraw="${esc(tk.id)}">Withdraw for good</button><button class="dbtn" type="button" data-withdraw-cancel="${esc(tk.id)}">Keep it</button></div></div>` : ""}</li>`).join("") : "<li>No takes yet.</li>"}</ul></section>`;
  }

  /* Release consent: separate from the recording consent, given or withdrawn by the person who recorded the take */
  function releaseControls(tk) {
    if (tk.release_consent === "given") return `<span class="mono" data-release-consent="given">Release allowed</span><button class="dbtn" type="button" data-release-withdraw="${esc(tk.id)}">Withdraw release consent</button>`;
    if (tk.release_consent === "withdrawn") return `<span class="mono" data-release-consent="withdrawn">Release consent withdrawn</span>`;
    const rc = st.data.release_consent;
    return `<button class="dbtn" type="button" data-release-ask="${esc(tk.id)}" aria-expanded="false">Allow release…</button>
      <div class="daw-withdraw" data-release-panel="${esc(tk.id)}" hidden><p data-release-statement>${esc(rc ? rc.statement : "")}</p>
        <div class="daw-rec-row"><button class="dbtn primary" type="button" data-release-give="${esc(tk.id)}">I agree</button><button class="dbtn" type="button" data-release-cancel="${esc(tk.id)}">Not now</button></div></div>`;
  }
  function vArrange() {
    const s = sess();
    const end = Math.max(32, Math.ceil(S.sessionEndBeat(s) / 4) * 4 + 8);
    const width = end * st.pxPerBeat;
    const bars = Math.ceil(end / S.beatsPerBar(s));
    const sel = s.clips.find((c) => c.id === st.selected);
    const ready = readyTakes();
    const silent = (c) => c.kind === "audio" && c.source.takeId && !ready.has(c.source.takeId);
    return `<section class="daw-panel" aria-labelledby="arr-h"><h2 id="arr-h">Arrangement</h2>
      <div class="daw-tools" role="toolbar" aria-label="Clip tools">
        <button class="dbtn" type="button" data-act="split" ${sel ? "" : "disabled"}>Split at playhead</button>
        <button class="dbtn" type="button" data-act="delete" ${sel ? "" : "disabled"}>Delete clip</button>
        <button class="dbtn" type="button" data-act="addpattern">Add pattern clip</button>
        <label class="dbtn file">Import beat<input type="file" accept="audio/*,.wav,.mp3,.m4a,.ogg" data-import hidden></label>
        <label class="daw-mini">Zoom<input type="range" min="8" max="64" step="4" value="${st.pxPerBeat}" data-zoom></label>
        ${sel ? `<span class="mono daw-sel" data-selected="${esc(sel.id)}">${esc(sel.name)} · ${bbt(s, sel.startBeat)} · ${S.clipBeats(s, sel).toFixed(2)} beats${sel.kind === "audio" ? ` · from ${sel.offsetSec.toFixed(2)} s of the take` : ""}</span>` : `<span class="daw-hint">Tap a clip to select it. Drag to move; drag its edges to trim.</span>`}
      </div>
      <p class="daw-hint daw-desktop-hint">Editing is easiest on a larger screen; the timeline scrolls sideways here.</p>
      <div class="daw-timeline" data-timeline>
        <div class="daw-lanes" style="--w:${width}px">
          <div class="daw-ruler" data-ruler style="width:${width}px">${Array.from({ length: bars }, (_, i) => `<span style="left:${i * S.beatsPerBar(s) * st.pxPerBeat}px">${i + 1}</span>`).join("")}</div>
          ${s.tracks.map((t) => `<div class="daw-lane" data-lane="${esc(t.id)}">
            <div class="daw-lane-head"><b>${esc(t.name)}</b><span class="mono">${esc(t.kind)}</span>
              <button class="dmini" type="button" data-toggle="mute" data-track="${esc(t.id)}" aria-pressed="${t.mute}">M</button>
              <button class="dmini" type="button" data-toggle="solo" data-track="${esc(t.id)}" aria-pressed="${t.solo}">S</button></div>
            <div class="daw-lane-body" style="width:${width}px">${s.clips.filter((c) => c.trackId === t.id).map((c) => `<div class="daw-clip ${c.kind} ${c.id === st.selected ? "sel" : ""} ${silent(c) ? "silent" : ""}" data-clip="${esc(c.id)}" ${silent(c) ? "data-silent" : ""} style="left:${c.startBeat * st.pxPerBeat}px;width:${Math.max(6, S.clipBeats(s, c) * st.pxPerBeat)}px" tabindex="0" aria-label="${esc(c.name)} at bar ${bbt(s, c.startBeat)}${silent(c) ? ", silent: its take is not available" : ""}">
              <span class="daw-handle l" data-trim="start" aria-hidden="true"></span><span class="daw-clip-name">${esc(c.name)}</span><span class="daw-handle r" data-trim="end" aria-hidden="true"></span></div>`).join("")}</div>
          </div>`).join("")}
          <div class="daw-playline" data-playline style="transform:translateX(${st.playhead * st.pxPerBeat}px)"></div>
        </div>
      </div></section>`;
  }

  function vMixer() {
    const s = sess();
    const stripHtml = (t) => `<div class="daw-strip" data-strip="${esc(t.id)}">
      <b class="daw-strip-name">${esc(t.name)}</b>
      <div class="daw-meter" data-meter="${esc(t.id)}" aria-hidden="true"></div>
      <label class="daw-mini">Level <output>${t.volumeDb.toFixed(1)} dB</output><input type="range" min="-60" max="6" step="0.5" value="${t.volumeDb}" data-mix="volumeDb" data-track="${esc(t.id)}"></label>
      <label class="daw-mini">Pan <output>${t.pan.toFixed(2)}</output><input type="range" min="-1" max="1" step="0.05" value="${t.pan}" data-mix="pan" data-track="${esc(t.id)}"></label>
      <div class="daw-rec-row"><button class="dmini" type="button" data-toggle="mute" data-track="${esc(t.id)}" aria-pressed="${t.mute}">Mute</button><button class="dmini" type="button" data-toggle="solo" data-track="${esc(t.id)}" aria-pressed="${t.solo}">Solo</button></div>
      <details><summary>EQ</summary>
        <label class="daw-mini">Low ${t.eq.lowDb} dB<input type="range" min="-12" max="12" step="0.5" value="${t.eq.lowDb}" data-eq="lowDb" data-track="${esc(t.id)}"></label>
        <label class="daw-mini">Mid ${t.eq.midDb} dB @ ${t.eq.midHz} Hz<input type="range" min="-12" max="12" step="0.5" value="${t.eq.midDb}" data-eq="midDb" data-track="${esc(t.id)}"></label>
        <label class="daw-mini">Mid freq<input type="range" min="200" max="5000" step="50" value="${t.eq.midHz}" data-eq="midHz" data-track="${esc(t.id)}"></label>
        <label class="daw-mini">High ${t.eq.highDb} dB<input type="range" min="-12" max="12" step="0.5" value="${t.eq.highDb}" data-eq="highDb" data-track="${esc(t.id)}"></label></details>
      <details><summary>Compressor ${t.comp.on ? "on" : "off"}</summary>
        <label class="check"><input type="checkbox" data-comp-on data-track="${esc(t.id)}" ${t.comp.on ? "checked" : ""}> On</label>
        <label class="daw-mini">Threshold ${t.comp.thresholdDb} dB<input type="range" min="-60" max="0" step="1" value="${t.comp.thresholdDb}" data-comp="thresholdDb" data-track="${esc(t.id)}"></label>
        <label class="daw-mini">Ratio ${t.comp.ratio}:1<input type="range" min="1" max="20" step="0.5" value="${t.comp.ratio}" data-comp="ratio" data-track="${esc(t.id)}"></label>
        <label class="daw-mini">Makeup ${t.comp.makeupDb} dB<input type="range" min="0" max="18" step="0.5" value="${t.comp.makeupDb}" data-comp="makeupDb" data-track="${esc(t.id)}"></label></details>
    </div>`;
    return `<section class="daw-panel" aria-labelledby="mix-h"><h2 id="mix-h">Mixer</h2>
      <div class="daw-mixer">${s.tracks.map(stripHtml).join("")}
        <div class="daw-strip master" data-strip="master"><b class="daw-strip-name">Master</b><div class="daw-meter" data-meter="master" aria-hidden="true"></div>
          <label class="daw-mini">Level <output>${s.master.volumeDb.toFixed(1)} dB</output><input type="range" min="-60" max="6" step="0.5" value="${s.master.volumeDb}" data-master></label></div>
      </div>
      <div class="daw-rec-row"><button class="dbtn primary" type="button" data-act="export" ${st.busy || !features().offline ? "disabled" : ""}>Export stereo WAV</button></div>
      ${st.exportUrl ? `<div class="daw-export" data-export><audio controls src="${esc(st.exportUrl)}" data-export-audio></audio><a class="dbtn" href="${esc(st.exportUrl)}" download="${esc(st.data.project.title)}-mix.wav">Download WAV</a>
        <span class="mono">${st.exportInfo ? `master v${st.exportInfo.version} · ${st.exportInfo.seconds.toFixed(1)} s · ${(st.exportInfo.bytes / 1024 / 1024).toFixed(2)} MB` : ""}</span></div>` : ""}
    </section>`;
  }

  function vPatterns() {
    const s = sess(); const p = s.patterns[0];
    return `<section class="daw-panel" aria-labelledby="pat-h"><h2 id="pat-h">Step sequencer · ${esc(p.name)}</h2>
      <div class="daw-grid-wrap"><table class="daw-steps"><tbody>${p.rows.map((r) => `<tr><th scope="row">${esc(r.sound)}</th>${r.steps.map((on, i) => `<td><button type="button" class="dstep ${i % 4 === 0 ? "beat" : ""}" aria-pressed="${on ? "true" : "false"}" aria-label="${esc(r.sound)} step ${i + 1}" data-step="${i}" data-row="${esc(r.id)}"></button></td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <div class="daw-rec-row"><button class="dbtn" type="button" data-act="addpattern">Place 1 bar at the playhead</button></div></section>`;
  }
  function vPiano() {
    const s = sess(); const p = s.patterns[0];
    const on = new Set(p.notes.map((n) => `${n.pitch}:${n.startStep}`));
    return `<section class="daw-panel" aria-labelledby="pr-h"><h2 id="pr-h">Piano roll · Keys</h2>
      <div class="daw-grid-wrap"><table class="daw-roll"><tbody>${PITCHES.map((pitch) => `<tr class="${NOTE_NAMES[pitch % 12].includes("#") ? "black" : ""}"><th scope="row">${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}</th>${Array.from({ length: S.STEPS }, (_, i) => `<td><button type="button" class="dstep ${i % 4 === 0 ? "beat" : ""}" aria-pressed="${on.has(`${pitch}:${i}`)}" aria-label="${NOTE_NAMES[pitch % 12]} step ${i + 1}" data-note="${pitch}" data-step="${i}"></button></td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <div class="daw-rec-row"><button class="dbtn" type="button" data-act="addnotes">Place 1 bar of keys at the playhead</button></div></section>`;
  }
  function vReview() {
    const masters = st.data.assets.filter((a) => a.kind === "master");
    const sel = masters.find((a) => a.id === st.reviewAsset) || masters[0];
    const notes = st.data.notes.filter((n) => sel && n.asset_id === sel.id);
    return `<section class="daw-panel" aria-labelledby="rev-h"><h2 id="rev-h">Listen and review</h2>
      ${masters.length ? `<label class="daw-mini">Mix<select data-review-asset>${masters.map((a) => `<option value="${esc(a.id)}" ${sel && a.id === sel.id ? "selected" : ""}>${esc(a.label)} · v${a.version}</option>`).join("")}</select></label>
        <audio controls data-review-audio preload="none"></audio><button class="dbtn" type="button" data-act="loadreview">Load this mix</button>
        <label class="daw-mini">Note at the current time<input data-note-body maxlength="2000" placeholder="e.g. vocal a little loud in the hook"></label>
        <button class="dbtn primary" type="button" data-act="addnote">Add note</button>
        <ul class="daw-list" data-notes>${notes.length ? notes.map((n) => `<li><button class="dmini" type="button" data-seek="${n.at_ms}">${fmtTime(n.at_ms / 1000)}</button> ${esc(n.body)} <span class="mono">${n.mine ? "you" : esc(n.author)}</span></li>`).join("") : "<li>No notes on this mix yet.</li>"}</ul>`
        : "<p>No exported mix yet. Export one from the Mixer, then review it here.</p>"}</section>`;
  }
  function vArchive() {
    const by = (k) => st.data.assets.filter((a) => a.kind === k);
    const assetRow = (a) => `<li><b>${esc(a.label)}</b><span class="mono">v${a.version} · ${((a.byte_size || 0) / 1024).toFixed(0)} KB${a.sha256 ? ` · sha256 ${esc(a.sha256.slice(0, 12))}…` : ""}</span><button class="dbtn" type="button" data-play-asset="${esc(a.id)}">Play</button></li>`;
    return `<section class="daw-panel" aria-labelledby="arc-h"><h2 id="arc-h">Archive</h2>
      <h3>Session versions</h3><ul class="daw-list" data-versions>${st.data.versions.length ? st.data.versions.map((v) => `<li><b>Version ${v.version}</b><span class="mono">${esc(new Date(v.saved_at).toLocaleString())}${v.note ? ` · ${esc(v.note)}` : ""}</span><button class="dbtn" type="button" data-open-version="${v.version}">Open this version</button></li>`).join("") : "<li>Not saved yet.</li>"}</ul>
      <h3>Takes (originals, never edited)</h3><ul class="daw-list">${st.data.takes.map((t) => `<li><b>${esc(t.label)}</b><span class="mono">${((t.duration_ms || 0) / 1000).toFixed(1)} s · ${esc(t.status)}</span>${t.status === "ready" ? `<button class="dbtn" type="button" data-play-take="${esc(t.id)}">Play</button>` : ""}</li>`).join("") || "<li>None.</li>"}</ul>
      <h3>Masters</h3><ul class="daw-list" data-masters>${by("master").map(assetRow).join("") || "<li>None.</li>"}</ul>
      <h3>Stems</h3><ul class="daw-list">${by("stem").map(assetRow).join("") || "<li>None.</li>"}</ul>
      <h3>Beats</h3><ul class="daw-list">${by("beat").map(assetRow).join("") || "<li>None.</li>"}</ul>
      <audio controls data-archive-audio hidden></audio></section>`;
  }
  function vBrand() {
    const art = st.data.assets.find((a) => a.id === st.data.project.artwork_asset_id);
    return `<section class="daw-panel" aria-labelledby="brand-h"><h2 id="brand-h">Artwork and credits</h2>
      <p>${art ? `Artwork: ${esc(art.label)} v${art.version}` : "No artwork yet."}</p><img data-artwork alt="Project artwork" hidden>
      <label class="dbtn file">Upload artwork<input type="file" accept="image/png,image/jpeg,image/webp" data-artwork-file hidden></label>
      <form data-credits class="daw-credits">${(st.data.credits.length ? st.data.credits : [{ name: "", role: "artist" }]).map((c, i) => `<div class="daw-credit"><input name="name${i}" value="${esc(c.name)}" maxlength="120" aria-label="Name"><select name="role${i}" aria-label="Role">${ROLES.map((r) => `<option ${c.role === r ? "selected" : ""}>${r}</option>`).join("")}</select></div>`).join("")}
        <div class="daw-rec-row"><button class="dbtn" type="button" data-act="addcredit">Add a credit</button><button class="dbtn primary" type="submit">Save credits</button></div></form>
      <p class="daw-hint">Releasing: export a master, then ask for a release; the owner approves it and Music review publishes it.</p>
      ${st.data.assets.some((a) => a.kind === "master") ? `<div class="daw-rec-row"><input data-release-title maxlength="200" placeholder="Release title" aria-label="Release title"><button class="dbtn" type="button" data-act="release">Ask to release the latest master</button></div>` : ""}
      <ul class="daw-list" data-releases>${st.data.releases.map((r) => `<li><b>${esc(r.title)}</b><span class="mono">${esc(r.status)}</span></li>`).join("")}</ul></section>`;
  }
  function vSetup() {
    const f = features();
    const ctx = engine.ctx;
    const row = (ok, what, why) => `<li data-feature="${esc(what)}" data-ok="${ok ? 1 : 0}"><b>${ok ? "✓" : "✕"} ${esc(what)}</b><span>${esc(why)}</span></li>`;
    return `<section class="daw-panel" aria-labelledby="set-h"><h2 id="set-h">Equipment and session setup</h2>
      <ul class="daw-list">${row(f.audio, "Playback", f.audio ? "Web Audio is available." : "This browser has no Web Audio.")}${row(f.microphone, "Microphone", f.microphone ? "Opens only when you press Record or Monitor." : "This browser cannot open a microphone here (it may need HTTPS).")}${row(f.recorder, "Recording", f.recorder ? `Records as ${recordType() || "the browser's default"}.` : "No MediaRecorder: recording is unavailable.")}${row(f.offline, "WAV export", f.offline ? "Renders the mix offline." : "No offline rendering: export is unavailable.")}${row(f.stereoPan, "Stereo pan", f.stereoPan ? "Pan works." : "Pan is not supported; tracks play centred.")}</ul>
      <button class="dbtn" type="button" data-act="devices" ${f.devices && f.microphone ? "" : "disabled"}>List input devices</button>
      <select data-device aria-label="Input device"><option value="">Default input</option></select>
      <p class="daw-hint">Listing devices asks for microphone permission once. ${ctx ? `Output latency ≈ ${Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000)} ms.` : "Press Play once to measure output latency."}</p>
      <p class="daw-hint">Borrowing gear (mics, interfaces, lights) is part of the separate hardware pilot, not this page.</p></section>`;
  }

  function draw() {
    if (!st.data) return;
    const v = st.view;
    root.innerHTML = `<header class="daw-head"><div><span class="daw-eyebrow">Creator Studio${context ? ` · ${esc(context)}` : ""}</span><h1 class="daw-title" data-daw-project="${esc(st.data.project.id)}">${esc(st.data.project.title)}</h1></div>
      <span class="daw-chip">Private project · ${esc(st.data.role)}</span></header>
      ${featureNotice()}
      ${transport()}
      <nav class="daw-tabs" aria-label="Studio views" ${allowed.length < VIEWS.length ? `data-locked-views="${esc(allowed.map(([v]) => v).join(","))}"` : ""}>${allowed.map(([id, label]) => `<button type="button" class="daw-tab" data-view="${id}" aria-current="${id === v ? "page" : "false"}">${label}</button>`).join("")}</nav>
      <p class="daw-status" data-daw-status role="status" aria-live="polite"></p>
      <div class="daw-body" data-daw-view="${v}">${{ record: vRecord, arrange: vArrange, mixer: vMixer, patterns: vPatterns, piano: vPiano, review: vReview, archive: vArchive, brand: vBrand, setup: vSetup }[v]()}</div>`;
    if (v === "brand") showArtwork();
  }
  async function showArtwork() {
    const id = st.data.project.artwork_asset_id; if (!id) return;
    const r = await api(`${base}/assets/${id}/play`, { method: "POST", body: {} });
    const img = $("[data-artwork]"); if (r.ok && img) { img.src = r.data.url; img.hidden = false; }
  }

  /* ---------- interaction ---------- */
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b || !st.data) return;
    const s = sess();
    if (b.dataset.view) { if (canView(b.dataset.view)) { st.view = b.dataset.view; draw(); } return; }
    const act = b.dataset.act;
    if (b.dataset.withdrawAsk || b.dataset.withdrawCancel) {
      const id = b.dataset.withdrawAsk || b.dataset.withdrawCancel;
      const panel = $(`[data-withdraw-panel="${CSS.escape(id)}"]`); const ask = $(`[data-withdraw-ask="${CSS.escape(id)}"]`);
      const open = Boolean(b.dataset.withdrawAsk) && panel.hidden;
      panel.hidden = !open; ask.setAttribute("aria-expanded", String(open));
      (open ? panel.querySelector("[data-withdraw-reason]") : ask).focus();
      return;
    }
    if (b.dataset.releaseAsk || b.dataset.releaseCancel) {
      const id = b.dataset.releaseAsk || b.dataset.releaseCancel;
      const panel = $(`[data-release-panel="${CSS.escape(id)}"]`); const ask = $(`[data-release-ask="${CSS.escape(id)}"]`);
      const open = Boolean(b.dataset.releaseAsk) && panel.hidden;
      panel.hidden = !open; ask.setAttribute("aria-expanded", String(open)); (open ? panel.querySelector("[data-release-give]") : ask).focus();
      return;
    }
    if (b.dataset.releaseGive || b.dataset.releaseWithdraw) {
      const id = b.dataset.releaseGive || b.dataset.releaseWithdraw; const give = Boolean(b.dataset.releaseGive);
      const rc = st.data.release_consent;
      b.disabled = true;
      const r = await api(`${base}/takes/${encodeURIComponent(id)}/release-consent${give ? "" : "/withdraw"}`, { method: "POST", body: give ? { accepted: true, version: rc.version, sha256: rc.sha256 } : {} });
      if (!st.data) return;
      if (!r.ok) { b.disabled = false; return say(r.data.error || "Refused.", "err"); }
      const tk = st.data.takes.find((x) => x.id === id); if (tk) tk.release_consent = r.data.release_consent;
      draw(); say(give ? "You agreed this take may be released in a master the owner approves." : "Release consent withdrawn. No new release can include this take.", "ok");
      return;
    }
    if (b.dataset.withdraw) {
      const id = b.dataset.withdraw; const li = b.closest("li");
      const reason = ((li && li.querySelector("[data-withdraw-reason]")) || { value: "" }).value.trim();
      b.disabled = true;
      const r = await api(`${base}/takes/${encodeURIComponent(id)}/withdraw`, { method: "POST", body: reason ? { reason } : {} });
      if (!st.data) return;
      if (!r.ok) { b.disabled = false; return say(r.data.error || "The withdrawal was refused.", "err"); }
      const tk = st.data.takes.find((x) => x.id === id);
      if (tk) { tk.status = "withdrawn"; tk.withdrawn_at = (r.data.take && r.data.take.withdrawn_at) || new Date().toISOString(); }
      purgeTakes(); draw();
      const h = $("[data-takes-heading]"); if (h) h.focus({ preventScroll: true });
      say("Consent withdrawn. This take will not be played again; clips that used it are silent.", "ok");
      return;
    }
    if (act === "play") return play();
    if (act === "stop") return stop();
    if (act === "home") { engine.stop(); st.playhead = 0; draw(); return; }
    if (act === "undo") return undo();
    if (act === "redo") return redo();
    if (act === "save") return save();
    if (act === "record") return record();
    if (act === "stoprec") return stopRecording();
    if (act === "keep") return keepTake();
    if (act === "retry") return retryTake();
    if (act === "export") return exportWav();
    if (act === "monitor") {
      try { st.monitoring = await engine.setMonitoring(!st.monitoring, st.deviceId || undefined); draw(); say(st.monitoring ? "Monitoring your input. Use headphones to avoid feedback." : "Monitoring off; the microphone is closed."); }
      catch (err) { st.monitoring = false; draw(); say(err && err.name === "NotAllowedError" ? "Microphone access was not allowed." : err.message, "err"); }
      return;
    }
    if (act === "split") { try { const r = S.splitClip(s, st.selected, st.playhead); st.selected = r.right; commit(r.session, "Split."); } catch (err) { say("Move the playhead inside the selected clip to split it.", "err"); } return; }
    if (act === "delete") { const id = st.selected; st.selected = null; commit(S.deleteClip(s, id), "Clip deleted. The take itself is untouched."); return; }
    if (act === "addpattern") { const t = s.tracks.find((x) => x.kind === "pattern"); if (!t) return; const r = S.addPatternClip(s, { trackId: t.id, startBeat: S.snapBeat(s, st.playhead), patternId: s.patterns[0].id }); commit(r.session, "Pattern placed."); return; }
    if (act === "addnotes") { const t = s.tracks.find((x) => x.kind === "instrument"); if (!t) return; const r = S.addPatternClip(s, { trackId: t.id, startBeat: S.snapBeat(s, st.playhead), patternId: s.patterns[0].id, kind: "midi" }); commit(r.session, "Keys placed."); return; }
    if (b.dataset.placeTake) {
      const tk = st.data.takes.find((x) => x.id === b.dataset.placeTake); const t = armedTrack();
      try { if (!(await revalidate()) || !readyTakes().has(tk.id)) { if (st.data) { draw(); say("That take is no longer available.", "err"); } return; } const buf = await fetchBuffer(`take:${tk.id}`, `${base}/takes/${tk.id}/play`); const r = S.addAudioClip(s, { trackId: t.id, startBeat: S.snapBeat(s, st.playhead), source: { takeId: tk.id }, durationSec: buf.duration, name: tk.label }); st.selected = r.clip.id; commit(r.session, `${tk.label} placed at ${bbt(s, st.playhead)}.`); }
      catch (err) { say(err.message, "err"); }
      return;
    }
    if (b.dataset.toggle) { const t = s.tracks.find((x) => x.id === b.dataset.track); commit(S.setTrack(s, t.id, { [b.dataset.toggle]: !t[b.dataset.toggle] })); return; }
    if (b.dataset.step != null && b.dataset.row) { commit(S.toggleStep(s, s.patterns[0].id, b.dataset.row, Number(b.dataset.step))); return; }
    if (b.dataset.step != null && b.dataset.note) { commit(S.toggleNote(s, s.patterns[0].id, Number(b.dataset.note), Number(b.dataset.step))); return; }
    if (act === "loadreview") {
      const sel = $("[data-review-asset]"); if (!sel) return;
      st.reviewAsset = sel.value;
      const r = await api(`${base}/assets/${sel.value}/play`, { method: "POST", body: {} });
      if (r.ok) { const a = $("[data-review-audio]"); a.src = r.data.url; say("Mix loaded. Play it, pause where you want to comment, and add a note."); } else say(r.data.error, "err");
      return;
    }
    if (act === "addnote") {
      const a = $("[data-review-audio]"); const body = $("[data-note-body]").value.trim();
      if (!body) return say("Write the note first.", "err");
      const assetId = ($("[data-review-asset]") || {}).value;
      const r = await api(`${base}/notes`, { method: "POST", body: { asset_id: assetId, at_ms: Math.round((a.currentTime || 0) * 1000), body } });
      if (!r.ok) return say(r.data.error || "Refused.", "err");
      const fresh = await api(base); if (fresh.ok) st.data.notes = fresh.data.view.notes;
      st.reviewAsset = assetId; draw(); say("Note added at " + fmtTime(a.currentTime || 0) + ".", "ok"); return;
    }
    if (b.dataset.seek) { const a = $("[data-review-audio]"); if (a) { a.currentTime = Number(b.dataset.seek) / 1000; a.play().catch(() => {}); } return; }
    if (b.dataset.playAsset || b.dataset.playTake) {
      pauseOtherAudio();
      const path = b.dataset.playAsset ? `${base}/assets/${b.dataset.playAsset}/play` : `${base}/takes/${b.dataset.playTake}/play`;
      const r = await api(path, { method: "POST", body: {} }); const a = $("[data-archive-audio]");
      if (r.ok && a) { a.hidden = false; a.src = r.data.url; a.play().catch(() => {}); } else say(r.data.error || "Refused.", "err"); return;
    }
    if (b.dataset.openVersion) {
      const r = await api(`${base}/sessions/${b.dataset.openVersion}`);
      if (!r.ok) return say(r.data.error, "err");
      commit(S.normalize(r.data.session.data), `Opened version ${b.dataset.openVersion}. Saving makes it the newest version; nothing older is lost.`);
      await loadBuffers(); return;
    }
    if (act === "addcredit") { st.data.credits = [...readCredits(), { name: "", role: "producer" }]; draw(); return; }
    if (act === "release") {
      const m = st.data.assets.filter((a) => a.kind === "master")[0]; const title = ($("[data-release-title]") || {}).value || st.data.project.title;
      const r = await api(`${base}/release-requests`, { method: "POST", body: { master_asset_id: m.id, title } });
      if (!r.ok) {
        const bl = r.data.detail && r.data.detail.blockers;
        return say(bl && bl.length ? `${r.data.error}: ${bl.map((x) => x.label || "a take").join(", ")}.` : (r.data.error || "Refused."), "err");
      }
      const fresh = await api(base); if (fresh.ok) st.data.releases = fresh.data.view.releases; draw(); say("Release requested. The owner approves it at Release Control.", "ok"); return;
    }
    if (act === "devices") {
      try { await engine.openInput(); const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput"); if (!st.monitoring) engine.closeInput();
        const sel = $("[data-device]"); sel.innerHTML = `<option value="">Default input</option>` + list.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === st.deviceId ? "selected" : ""}>${esc(d.label || `Input ${i + 1}`)}</option>`).join(""); say(`${list.length} input device${list.length === 1 ? "" : "s"} found. The microphone is closed again.`); }
      catch (err) { say(err && err.name === "NotAllowedError" ? "Microphone permission was not given." : err.message, "err"); }
    }
  });
  function readCredits() {
    const f = $("[data-credits]"); if (!f) return st.data.credits;
    const out = []; for (let i = 0; f.elements[`name${i}`]; i++) out.push({ name: f.elements[`name${i}`].value.trim(), role: f.elements[`role${i}`].value });
    return out;
  }
  root.addEventListener("submit", async (e) => {
    if (!e.target.matches("[data-credits]")) return;
    e.preventDefault();
    const credits = readCredits().filter((c) => c.name);
    const r = await api(`${base}/credits`, { method: "POST", body: { credits } });
    if (!r.ok) return say(r.data.error || "Refused.", "err");
    st.data.credits = credits; draw(); say("Credits saved.", "ok");
  });
  root.addEventListener("change", async (e) => {
    if (!st.data) return;
    const el = e.target; const s = sess();
    if (el.matches("[data-consent]")) { st.consent = el.checked; draw(); return; }
    if (el.matches("[data-import]")) { importBeat(el.files && el.files[0]); return; }
    if (el.matches("[data-device]")) { st.deviceId = el.value; return; }
    if (el.matches("[data-artwork-file]")) {
      const file = el.files && el.files[0]; if (!file) return;
      try { const { id } = await upload("asset", file, { kind: "artwork", label: "Artwork" }); const r = await api(`${base}/artwork`, { method: "POST", body: { asset_id: id } }); if (!r.ok) throw new Error(r.data.error); const fresh = await api(base); if (fresh.ok) st.data = { ...st.data, ...fresh.data.view, session: st.data.session }; draw(); say("Artwork saved.", "ok"); }
      catch (err) { say(err.message, "err"); }
      return;
    }
    if (el.dataset.set) {
      const v = el.type === "checkbox" ? el.checked : el.dataset.set === "snap" ? el.value : Number(el.value);
      commit(S.setSession(s, { [el.dataset.set]: v })); return;
    }
    if (el.dataset.mix) { commit(S.setTrack(s, el.dataset.track, { [el.dataset.mix]: Number(el.value) })); return; }
    if (el.dataset.eq) { commit(S.setTrack(s, el.dataset.track, { eq: { [el.dataset.eq]: Number(el.value) } })); return; }
    if (el.dataset.comp) { commit(S.setTrack(s, el.dataset.track, { comp: { [el.dataset.comp]: Number(el.value) } })); return; }
    if (el.matches("[data-comp-on]")) { commit(S.setTrack(s, el.dataset.track, { comp: { on: el.checked } })); return; }
    if (el.matches("[data-master]")) { commit(S.setSession(s, { master: { volumeDb: Number(el.value) } })); return; }
    if (el.matches("[data-zoom]")) { st.pxPerBeat = Number(el.value); draw(); return; }
    if (el.matches("[data-review-asset]")) { st.reviewAsset = el.value; draw(); }
  });
  /* live feedback while a slider moves, committed on change */
  root.addEventListener("input", (e) => {
    const el = e.target; if (!st.data || (!el.dataset.mix && !el.matches("[data-master]"))) return;
    const out = el.parentElement.querySelector("output"); if (out) out.textContent = el.dataset.mix === "pan" ? Number(el.value).toFixed(2) : `${Number(el.value).toFixed(1)} dB`;
    if (engine.ctx) { const live = el.matches("[data-master]") ? S.setSession(sess(), { master: { volumeDb: Number(el.value) } }) : S.setTrack(sess(), el.dataset.track, { [el.dataset.mix]: Number(el.value) }); engine.apply(live); }
  });

  /* ---------- timeline: select, drag, trim, set playhead ---------- */
  let drag = null;
  root.addEventListener("pointerdown", (e) => {
    const ruler = e.target.closest("[data-ruler]");
    if (ruler) { const r = ruler.getBoundingClientRect(); st.playhead = S.snapBeat(sess(), (e.clientX - r.left) / st.pxPerBeat); if (engine.playing) play(); else draw(); return; }
    const clipEl = e.target.closest("[data-clip]"); if (!clipEl) return;
    const id = clipEl.dataset.clip; const c = sess().clips.find((x) => x.id === id); if (!c) return;
    st.selected = id;
    drag = { id, mode: e.target.dataset.trim || "move", x0: e.clientX, start: c.startBeat, end: S.clipEndBeat(sess(), c), el: clipEl, pointer: e.pointerId, moved: false };
    clipEl.setPointerCapture(e.pointerId);
    for (const n of root.querySelectorAll(".daw-clip.sel")) n.classList.remove("sel");
    clipEl.classList.add("sel");
    e.preventDefault();
  });
  root.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dBeat = (e.clientX - drag.x0) / st.pxPerBeat;
    if (Math.abs(e.clientX - drag.x0) > 3) drag.moved = true;
    const px = (b) => `${b * st.pxPerBeat}px`;
    if (drag.mode === "move") drag.el.style.left = px(Math.max(0, drag.start + dBeat));
    if (drag.mode === "start") { const ns = Math.min(drag.end - 0.0625, Math.max(0, drag.start + dBeat)); drag.el.style.left = px(ns); drag.el.style.width = px(drag.end - ns); }
    if (drag.mode === "end") drag.el.style.width = px(Math.max(0.0625, drag.end - drag.start + dBeat));
  });
  root.addEventListener("pointerup", (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const d = drag; drag = null;
    const dBeat = (e.clientX - d.x0) / st.pxPerBeat; const s = sess();
    if (!d.moved) { draw(); return; }
    let lane = null;
    if (d.mode === "move") { const under = document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.dataset && n.dataset.lane); lane = under ? under.dataset.lane : null; }
    const next = d.mode === "move" ? S.moveClip(s, d.id, d.start + dBeat, lane) : d.mode === "start" ? S.trimStart(s, d.id, d.start + dBeat) : S.trimEnd(s, d.id, d.end + dBeat);
    commit(next, d.mode === "move" ? "Moved." : "Trimmed. The original take is unchanged.");
  });
  root.addEventListener("keydown", (e) => {
    if (!st.data || e.target.matches("input, textarea, select")) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
    else if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
    else if (e.key === " ") { e.preventDefault(); engine.playing ? stop() : play(); }
    else if ((e.key === "Delete" || e.key === "Backspace") && st.selected) { const id = st.selected; st.selected = null; commit(S.deleteClip(sess(), id)); }
    else if (e.key.toLowerCase() === "s" && st.selected) { try { const r = S.splitClip(sess(), st.selected, st.playhead); st.selected = r.right; commit(r.session, "Split."); } catch (err) { /* playhead outside */ } }
  });
  root.setAttribute("tabindex", "-1");
  globalThis.addEventListener("beforeunload", (e) => { if (st.dirty) { e.preventDefault(); e.returnValue = ""; } });
  /* leaving the page (or the browser freezing it) disposes the private audio; coming back reloads from the server */
  globalThis.addEventListener("pagehide", () => dispose());
  globalThis.addEventListener("pageshow", (e) => { if (e.persisted) load().then((ok) => { if (ok) draw(); }); });

  if (!(await load())) return null;
  draw();
  say(st.baseVersion ? `Opened version ${st.baseVersion}.` : "New project: import a beat, then record over it.");
  tick();
  /* a handle for tests and for the hosting page */
  return { state: st, session: sess, engine, save, reload: () => load().then((ok) => { if (ok) draw(); return ok; }), revalidate, dispose, buffers };
}
