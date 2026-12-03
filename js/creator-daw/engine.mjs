/* Creator Studio DAW: the audio engine (Web Audio). It plays a session, records the microphone, monitors and renders
   a stereo mix offline. The microphone is opened ONLY by startRecording() or setMonitoring(true), each called from
   an explicit button; nothing here asks for a device on load. Every track runs through the same chain live and in
   the offline render: clip gain → fader → low shelf / mid peak / high shelf EQ → compressor → pan → meter → master. */
import { audible, dbToGain, beatsToSec, clipBeats, sessionEndBeat, beatsPerBar, STEPS } from "./session.mjs";

const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;

export function features() {
  const md = globalThis.navigator && navigator.mediaDevices;
  return {
    audio: Boolean(AC),
    offline: Boolean(OAC),
    microphone: Boolean(md && md.getUserMedia),
    recorder: Boolean(globalThis.MediaRecorder),
    devices: Boolean(md && md.enumerateDevices),
    stereoPan: Boolean(AC && AC.prototype && "createStereoPanner" in AC.prototype),
  };
}
export const RECORD_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"];
export function recordType() {
  if (!globalThis.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
  return RECORD_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

/* ---------- the per-track chain, shared by live playback and offline render ---------- */
function strip(ctx, t, out) {
  const input = ctx.createGain();
  const fader = ctx.createGain();
  const low = ctx.createBiquadFilter(); low.type = "lowshelf"; low.frequency.value = 200;
  const mid = ctx.createBiquadFilter(); mid.type = "peaking"; mid.Q.value = 1;
  const high = ctx.createBiquadFilter(); high.type = "highshelf"; high.frequency.value = 6000;
  const comp = ctx.createDynamicsCompressor();
  const makeup = ctx.createGain();
  const bypass = ctx.createGain();
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
  const meter = ctx.createAnalyser(); meter.fftSize = 512;
  input.connect(fader); fader.connect(low); low.connect(mid); mid.connect(high);
  high.connect(comp); comp.connect(makeup); makeup.connect(pan);
  high.connect(bypass); bypass.connect(pan);
  pan.connect(meter); meter.connect(out);
  const s = { input, fader, low, mid, high, comp, makeup, bypass, pan, meter };
  applyStrip(s, t, true, ctx);
  return s;
}
function applyStrip(s, t, heard, ctx) {
  const now = ctx.currentTime;
  s.fader.gain.setTargetAtTime(heard ? dbToGain(t.volumeDb) : 0, now, 0.01);
  s.low.gain.value = t.eq.lowDb; s.mid.gain.value = t.eq.midDb; s.mid.frequency.value = t.eq.midHz; s.high.gain.value = t.eq.highDb;
  s.comp.threshold.value = t.comp.thresholdDb; s.comp.ratio.value = t.comp.ratio;
  s.comp.attack.value = t.comp.attackMs / 1000; s.comp.release.value = t.comp.releaseMs / 1000;
  s.makeup.gain.value = t.comp.on ? dbToGain(t.comp.makeupDb) : 0;
  s.bypass.gain.value = t.comp.on ? 0 : 1;
  if (s.pan.pan) s.pan.pan.value = t.pan;
}

/* ---------- instruments: original synthesized drums and a simple keys voice ---------- */
let noise = null;
function noiseBuffer(ctx) {
  if (noise && noise.sampleRate === ctx.sampleRate) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
  const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noise;
}
function drum(ctx, sound, when, out, vel = 1) {
  const g = ctx.createGain(); g.connect(out);
  if (sound === "kick") {
    const o = ctx.createOscillator(); o.type = "sine"; o.connect(g);
    o.frequency.setValueAtTime(140, when); o.frequency.exponentialRampToValueAtTime(42, when + 0.18);
    g.gain.setValueAtTime(0.9 * vel, when); g.gain.exponentialRampToValueAtTime(0.001, when + 0.35);
    o.start(when); o.stop(when + 0.4);
    return;
  }
  const n = ctx.createBufferSource(); n.buffer = noiseBuffer(ctx);
  const f = ctx.createBiquadFilter();
  f.type = sound === "hat" ? "highpass" : "bandpass"; f.frequency.value = sound === "hat" ? 7000 : sound === "clap" ? 1500 : 1800;
  n.connect(f); f.connect(g);
  const len = sound === "hat" ? 0.05 : sound === "clap" ? 0.18 : 0.2;
  g.gain.setValueAtTime((sound === "hat" ? 0.35 : 0.6) * vel, when); g.gain.exponentialRampToValueAtTime(0.001, when + len);
  n.start(when); n.stop(when + len + 0.02);
  if (sound === "snare") {
    const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = 190; const og = ctx.createGain(); o.connect(og); og.connect(out);
    og.gain.setValueAtTime(0.4 * vel, when); og.gain.exponentialRampToValueAtTime(0.001, when + 0.12); o.start(when); o.stop(when + 0.15);
  }
}
function note(ctx, pitch, when, dur, out, vel = 0.8) {
  const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.value = 440 * Math.pow(2, (pitch - 69) / 12);
  const g = ctx.createGain(); o.connect(g); g.connect(out);
  g.gain.setValueAtTime(0.0001, when); g.gain.exponentialRampToValueAtTime(0.35 * vel, when + 0.01);
  g.gain.setValueAtTime(0.35 * vel, when + Math.max(0.02, dur - 0.05)); g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  o.start(when); o.stop(when + dur + 0.02);
}
function click(ctx, when, accent, out) {
  const o = ctx.createOscillator(); o.frequency.value = accent ? 1760 : 1100;
  const g = ctx.createGain(); o.connect(g); g.connect(out);
  g.gain.setValueAtTime(0.25, when); g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
  o.start(when); o.stop(when + 0.06);
}

/* ---------- schedule a session into a context (live or offline) ---------- */
export function schedule(ctx, session, buffers, { fromBeat = 0, when = ctx.currentTime, out, strips, untilBeat } = {}) {
  const heard = audible(session);
  const fromSec = beatsToSec(session, fromBeat);
  const sources = [];
  const end = untilBeat ?? sessionEndBeat(session);
  for (const c of session.clips) {
    const s = strips.get(c.trackId);
    if (!s || !heard.has(c.trackId)) continue;
    const clipStart = beatsToSec(session, c.startBeat);
    if (c.kind === "audio") {
      const buf = buffers.get(c.source.takeId ? `take:${c.source.takeId}` : `asset:${c.source.assetId}`);
      if (!buf) continue;
      const clipEnd = clipStart + c.lengthSec;
      if (clipEnd <= fromSec) continue;
      const skip = Math.max(0, fromSec - clipStart);
      const src = ctx.createBufferSource(); src.buffer = buf;
      const g = ctx.createGain(); g.gain.value = dbToGain(c.gainDb || 0); src.connect(g); g.connect(s.input);
      src.start(when + Math.max(0, clipStart - fromSec), c.offsetSec + skip, c.lengthSec - skip);
      sources.push(src);
    } else {
      const pat = session.patterns.find((p) => p.id === c.source.patternId);
      if (!pat) continue;
      const stepBeats = beatsPerBar(session) / STEPS;
      const total = Math.round(clipBeats(session, c) / stepBeats);
      for (let i = 0; i < total; i++) {
        const beat = c.startBeat + i * stepBeats;
        if (beat < fromBeat || beat >= end) continue;
        const t = when + beatsToSec(session, beat - fromBeat);
        const step = i % STEPS;
        if (c.kind === "pattern") for (const row of pat.rows) { if (row.steps[step]) drum(ctx, row.sound, t, s.input); }
        else for (const n of pat.notes) { if (n.startStep === step) note(ctx, n.pitch, t, beatsToSec(session, n.lengthSteps * stepBeats), s.input, n.velocity); }
      }
    }
  }
  return sources;
}

export class Engine {
  constructor() { this.ctx = null; this.strips = new Map(); this.master = null; this.sources = []; this.playing = false; this.startAt = 0; this.fromBeat = 0; this.stream = null; this.monitorNode = null; this.clickTimer = null; }
  async ensure() {
    if (!AC) throw new Error("This browser has no Web Audio; playback and recording are unavailable here.");
    if (!this.ctx) this.ctx = new AC({ latencyHint: "interactive" });
    if (this.ctx.state === "suspended") await this.ctx.resume();
    return this.ctx;
  }
  wire(session) {
    const ctx = this.ctx;
    if (!this.master) { this.master = ctx.createGain(); this.masterMeter = ctx.createAnalyser(); this.masterMeter.fftSize = 512; this.master.connect(this.masterMeter); this.masterMeter.connect(ctx.destination); }
    this.master.gain.value = dbToGain(session.master.volumeDb);
    const heard = audible(session);
    for (const t of session.tracks) {
      if (!this.strips.has(t.id)) this.strips.set(t.id, strip(ctx, t, this.master));
      applyStrip(this.strips.get(t.id), t, heard.has(t.id), ctx);
    }
  }
  apply(session) { if (this.ctx) this.wire(session); }
  async play(session, buffers, fromBeat) {
    await this.ensure();
    this.stop();
    this.wire(session);
    const when = this.ctx.currentTime + 0.08;
    this.sources = schedule(this.ctx, session, buffers, { fromBeat, when, out: this.master, strips: this.strips });
    if (session.metronome) this.scheduleClicks(session, fromBeat, when, 64);
    this.playing = true; this.startAt = when; this.fromBeat = fromBeat; this.session = session;
  }
  scheduleClicks(session, fromBeat, when, beats) {
    const bpb = beatsPerBar(session);
    const first = Math.ceil(fromBeat - 1e-6);
    for (let b = first; b < fromBeat + beats; b++) click(this.ctx, when + beatsToSec(session, b - fromBeat), b % bpb === 0, this.ctx.destination);
  }
  /* count-in: N bars of clicks, resolving when the downbeat arrives */
  async countIn(session, bars) {
    await this.ensure();
    const beats = bars * beatsPerBar(session);
    if (!beats) return;
    const when = this.ctx.currentTime + 0.05;
    for (let b = 0; b < beats; b++) click(this.ctx, when + beatsToSec(session, b), b % beatsPerBar(session) === 0, this.ctx.destination);
    await new Promise((r) => setTimeout(r, Math.round((0.05 + beatsToSec(session, beats)) * 1000)));
  }
  stop() {
    for (const s of this.sources) { try { s.stop(); } catch (e) { /* already ended */ } }
    this.sources = [];
    if (this.playing && this.ctx) this.fromBeat = this.position();
    this.playing = false;
  }
  position() {
    if (!this.playing || !this.ctx || !this.session) return this.fromBeat;
    return this.fromBeat + Math.max(0, this.ctx.currentTime - this.startAt) / (60 / this.session.tempo);
  }
  level(trackId) {
    const a = trackId === "master" ? this.masterMeter : this.strips.get(trackId)?.meter;
    if (!a) return 0;
    const d = new Float32Array(a.fftSize); a.getFloatTimeDomainData(d);
    let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    return Math.sqrt(sum / d.length);
  }

  /* ---------- the microphone: only on an explicit choice ---------- */
  async openInput(deviceId) {
    if (!features().microphone) throw new Error("This browser cannot open a microphone here.");
    if (this.stream) return this.stream;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId: { exact: deviceId }, echoCancellation: false, noiseSuppression: false } : { echoCancellation: false, noiseSuppression: false } });
    return this.stream;
  }
  closeInput() {
    if (this.monitorNode) { try { this.monitorNode.disconnect(); } catch (e) { /* gone */ } this.monitorNode = null; }
    if (this.stream) { this.stream.getTracks().forEach((t) => t.stop()); this.stream = null; }
  }
  async setMonitoring(on, deviceId) {
    await this.ensure();
    if (!on) { if (this.monitorNode) { this.monitorNode.disconnect(); this.monitorNode = null; } if (!this.recorder) this.closeInput(); return false; }
    const stream = await this.openInput(deviceId);
    this.monitorNode = this.ctx.createMediaStreamSource(stream);
    this.monitorNode.connect(this.ctx.destination);
    return true;
  }
  async startRecording(deviceId) {
    if (!features().recorder) throw new Error("This browser cannot record audio here.");
    const stream = await this.openInput(deviceId);
    const type = recordType();
    const chunks = [];
    this.recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    this.recorder.addEventListener("dataavailable", (e) => { if (e.data && e.data.size) chunks.push(e.data); });
    const done = new Promise((resolve) => this.recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: (this.recorder.mimeType || type || "audio/webm").split(";")[0] }))));
    this.recordStartedAt = performance.now();
    this.recorder.start(250);
    return { stop: async () => { if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop(); const blob = await done; this.recorder = null; if (!this.monitorNode) this.closeInput(); return { blob, durationMs: performance.now() - this.recordStartedAt }; } };
  }
  async decode(arrayBuffer) {
    await this.ensure();
    return this.ctx.decodeAudioData(arrayBuffer.slice(0));
  }
}

/* ---------- offline render: the whole arrangement, stereo, at 44.1 kHz ---------- */
export async function render(session, buffers, { sampleRate = 44100, tailSec = 1 } = {}) {
  if (!OAC) throw new Error("This browser cannot render a mix offline.");
  const endBeat = sessionEndBeat(session);
  if (!(endBeat > 0)) throw new Error("There is nothing in the arrangement to export yet.");
  const length = Math.ceil((beatsToSec(session, endBeat) + tailSec) * sampleRate);
  const ctx = new OAC(2, length, sampleRate);
  const master = ctx.createGain(); master.gain.value = dbToGain(session.master.volumeDb); master.connect(ctx.destination);
  const strips = new Map(session.tracks.map((t) => [t.id, strip(ctx, t, master)]));
  const heard = audible(session);
  for (const t of session.tracks) applyStrip(strips.get(t.id), t, heard.has(t.id), ctx);
  schedule(ctx, session, buffers, { fromBeat: 0, when: 0, out: master, strips, untilBeat: endBeat });
  return ctx.startRendering();
}
