/* Creator Studio DAW: the session model. Pure data and pure edits, no DOM and no audio, so the same rules run in
   the browser and in Node tests (scripts/test/creator-daw.test.mjs).

   One session per project version. Every Floor 4 view (record, arrange, mixer, patterns, piano roll, review,
   archive) and Creator Studio itself read and edit this one object; the server stores it as numbered versions.
   Clips never contain audio: an audio clip names a take (creator_studio_takes) or an asset (an imported beat), plus
   where it starts on the timeline and which part of the source it plays. Trimming and splitting change only those
   numbers, so an original take is never altered.

   Time: the timeline is in beats (quarter notes) from the start of bar 1. Audio sources are in seconds. */

export const SCHEMA = 1;
export const SNAPS = { off: 0, "1/1": 4, "1/2": 2, "1/4": 1, "1/8": 0.5, "1/16": 0.25 };
export const DRUMS = ["kick", "snare", "hat", "clap"];
export const STEPS = 16;

let counter = 0;
export function newId(prefix) {
  counter = (counter + 1) % 1e6;
  const rand = globalThis.crypto && globalThis.crypto.getRandomValues ? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, "0")).join("") : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${rand}${counter.toString(36)}`;
}

export function track(kind, name, extra = {}) {
  return {
    id: newId("trk"), kind, name, armed: false, monitor: false,
    volumeDb: 0, pan: 0, mute: false, solo: false,
    eq: { lowDb: 0, midDb: 0, midHz: 1200, highDb: 0 },
    comp: { on: kind === "audio", thresholdDb: -18, ratio: 3, attackMs: 10, releaseMs: 120, makeupDb: 2 },
    ...extra,
  };
}

/* A new project: a beat track, an armed vocal track, a drum pattern track and an instrument track. */
export function emptySession() {
  const beat = track("beat", "Beat");
  const vocal = track("audio", "Vocal", { armed: true, role: "vocal" });
  const drums = track("pattern", "Drums");
  const keys = track("instrument", "Keys");
  const pattern = { id: newId("pat"), name: "Pattern 1", rows: DRUMS.map((sound) => ({ id: newId("row"), sound, steps: Array(STEPS).fill(0) })), notes: [] };
  return {
    schema: SCHEMA, tempo: 90, timeSig: [4, 4], snap: "1/4", metronome: true, countInBars: 1,
    loop: { on: false, start: 0, end: 16 },
    tracks: [beat, vocal, drums, keys],
    clips: [], patterns: [pattern],
    master: { volumeDb: 0 },
  };
}

export function normalize(raw) {
  const s = raw && typeof raw === "object" ? JSON.parse(JSON.stringify(raw)) : emptySession();
  if (!Array.isArray(s.tracks) || !s.tracks.length) return emptySession();
  s.schema = SCHEMA;
  s.tempo = clamp(Number(s.tempo) || 90, 40, 240);
  s.snap = s.snap in SNAPS ? s.snap : "1/4";
  s.countInBars = clamp(Math.round(Number(s.countInBars ?? 1)), 0, 2);
  s.metronome = s.metronome !== false;
  s.clips = Array.isArray(s.clips) ? s.clips : [];
  s.patterns = Array.isArray(s.patterns) && s.patterns.length ? s.patterns : emptySession().patterns;
  s.master = s.master || { volumeDb: 0 };
  return s;
}

/* ---------- time ---------- */
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const secPerBeat = (s) => 60 / s.tempo;
export const beatsToSec = (s, beats) => beats * secPerBeat(s);
export const secToBeats = (s, sec) => sec / secPerBeat(s);
export const beatsPerBar = (s) => (s.timeSig && s.timeSig[0]) || 4;
export function snapBeat(s, beat, override) {
  const grid = SNAPS[override ?? s.snap] || 0;
  if (!grid) return Math.max(0, beat);
  return Math.max(0, Math.round(beat / grid) * grid);
}
/* how long a clip lasts on the timeline, in beats */
export function clipBeats(s, c) {
  if (c.kind === "audio") return secToBeats(s, c.lengthSec);
  return c.lengthBeats;
}
export function clipEndBeat(s, c) { return c.startBeat + clipBeats(s, c); }
export function sessionEndBeat(s) {
  return s.clips.reduce((m, c) => Math.max(m, clipEndBeat(s, c)), 0);
}

/* ---------- edits (each returns a new session; the caller records history) ---------- */
const copy = (s) => JSON.parse(JSON.stringify(s));
function find(s, id) { const c = s.clips.find((x) => x.id === id); if (!c) throw new Error(`no clip ${id}`); return c; }

export function addAudioClip(s0, { trackId, startBeat, source, durationSec, name }) {
  if (!s0.tracks.some((t) => t.id === trackId)) throw new Error("no such track");
  if (!(durationSec > 0)) throw new Error("an audio clip needs a duration");
  const s = copy(s0);
  const clip = { id: newId("clp"), trackId, kind: "audio", name: name || "Audio", source: { ...source }, startBeat: Math.max(0, startBeat), offsetSec: 0, lengthSec: durationSec, sourceSec: durationSec, gainDb: 0 };
  s.clips.push(clip);
  return { session: s, clip };
}
export function addPatternClip(s0, { trackId, startBeat, patternId, bars = 1, kind = "pattern" }) {
  const s = copy(s0);
  const clip = { id: newId("clp"), trackId, kind, name: s.patterns.find((p) => p.id === patternId)?.name || "Pattern", source: { patternId }, startBeat: Math.max(0, startBeat), lengthBeats: bars * beatsPerBar(s), gainDb: 0 };
  s.clips.push(clip);
  return { session: s, clip };
}
export function moveClip(s0, id, startBeat, trackId) {
  const s = copy(s0);
  const c = find(s, id);
  c.startBeat = snapBeat(s, startBeat);
  if (trackId && trackId !== c.trackId) {
    const from = s.tracks.find((t) => t.id === c.trackId), to = s.tracks.find((t) => t.id === trackId);
    if (!to) throw new Error("no such track");
    const audioLike = (t) => t.kind === "audio" || t.kind === "beat";
    if (audioLike(from) === audioLike(to)) c.trackId = trackId; /* audio stays on audio lanes, notes on note lanes */
  }
  return s;
}
/* Trim the start: the clip starts later and plays later in its source; its end stays where it was. */
export function trimStart(s0, id, newStartBeat) {
  const s = copy(s0);
  const c = find(s, id);
  const end = clipEndBeat(s, c);
  const start = clamp(snapBeat(s, newStartBeat), 0, end - 0.0625);
  const delta = start - c.startBeat;
  if (c.kind === "audio") {
    const dSec = beatsToSec(s, delta);
    const offset = clamp(c.offsetSec + dSec, 0, c.sourceSec - 0.01);
    const applied = offset - c.offsetSec;
    c.offsetSec = offset;
    c.lengthSec = Math.max(0.01, c.lengthSec - applied);
    c.startBeat = c.startBeat + secToBeats(s, applied);
  } else {
    c.startBeat = start;
    c.lengthBeats = Math.max(0.25, end - start);
  }
  return s;
}
/* Trim the end: the clip stops sooner (or later, up to the end of its source). */
export function trimEnd(s0, id, newEndBeat) {
  const s = copy(s0);
  const c = find(s, id);
  const end = Math.max(c.startBeat + 0.0625, snapBeat(s, newEndBeat));
  if (c.kind === "audio") c.lengthSec = clamp(beatsToSec(s, end - c.startBeat), 0.01, c.sourceSec - c.offsetSec);
  else c.lengthBeats = Math.max(0.25, end - c.startBeat);
  return s;
}
export function splitClip(s0, id, atBeat) {
  const s = copy(s0);
  const c = find(s, id);
  const end = clipEndBeat(s, c);
  if (!(atBeat > c.startBeat + 1e-6 && atBeat < end - 1e-6)) throw new Error("split point is outside the clip");
  const right = { ...JSON.parse(JSON.stringify(c)), id: newId("clp") };
  if (c.kind === "audio") {
    const leftSec = beatsToSec(s, atBeat - c.startBeat);
    right.offsetSec = c.offsetSec + leftSec;
    right.lengthSec = c.lengthSec - leftSec;
    c.lengthSec = leftSec;
  } else {
    right.lengthBeats = end - atBeat;
    c.lengthBeats = atBeat - c.startBeat;
  }
  right.startBeat = atBeat;
  s.clips.push(right);
  return { session: s, left: c.id, right: right.id };
}
export function deleteClip(s0, id) {
  const s = copy(s0);
  s.clips = s.clips.filter((c) => c.id !== id);
  return s;
}
export function setClipSource(s0, id, source, durationSec) {
  const s = copy(s0);
  const c = find(s, id);
  c.source = { ...source };
  c.offsetSec = 0; c.sourceSec = durationSec; c.lengthSec = Math.min(c.lengthSec, durationSec);
  return s;
}
export function setTrack(s0, trackId, patch) {
  const s = copy(s0);
  const t = s.tracks.find((x) => x.id === trackId);
  if (!t) throw new Error("no such track");
  for (const [k, v] of Object.entries(patch)) {
    if (k === "eq" || k === "comp") t[k] = { ...t[k], ...v };
    else t[k] = v;
  }
  t.volumeDb = clamp(Number(t.volumeDb), -60, 6);
  t.pan = clamp(Number(t.pan), -1, 1);
  return s;
}
export function setSession(s0, patch) {
  const s = copy(s0);
  Object.assign(s, patch);
  return normalize(s);
}
export function toggleStep(s0, patternId, rowId, step) {
  const s = copy(s0);
  const row = s.patterns.find((p) => p.id === patternId)?.rows.find((r) => r.id === rowId);
  if (!row) throw new Error("no such row");
  row.steps[step] = row.steps[step] ? 0 : 1;
  return s;
}
export function toggleNote(s0, patternId, pitch, step) {
  const s = copy(s0);
  const p = s.patterns.find((x) => x.id === patternId);
  if (!p) throw new Error("no such pattern");
  const i = p.notes.findIndex((n) => n.pitch === pitch && n.startStep === step);
  if (i >= 0) p.notes.splice(i, 1);
  else p.notes.push({ pitch, startStep: step, lengthSteps: 1, velocity: 0.8 });
  return s;
}

/* Which tracks are heard: solo wins; mute always silences. */
export function audible(s) {
  const anySolo = s.tracks.some((t) => t.solo);
  return new Set(s.tracks.filter((t) => !t.mute && (!anySolo || t.solo)).map((t) => t.id));
}
export const dbToGain = (db) => (db <= -60 ? 0 : Math.pow(10, db / 20));

/* ---------- history: undo / redo over whole-session snapshots ---------- */
export class History {
  constructor(session, limit = 100) { this.past = []; this.future = []; this.present = session; this.limit = limit; }
  push(next) {
    if (JSON.stringify(next) === JSON.stringify(this.present)) return this.present;
    this.past.push(this.present);
    if (this.past.length > this.limit) this.past.shift();
    this.present = next; this.future = [];
    return next;
  }
  undo() { if (!this.past.length) return this.present; this.future.push(this.present); this.present = this.past.pop(); return this.present; }
  redo() { if (!this.future.length) return this.present; this.past.push(this.present); this.present = this.future.pop(); return this.present; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}

/* ---------- stereo WAV (16-bit PCM) ---------- */
export function encodeWav(left, right, sampleRate) {
  const frames = left.length;
  const buffer = new ArrayBuffer(44 + frames * 4);
  const v = new DataView(buffer);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + frames * 4, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, frames * 4, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i])), r = Math.max(-1, Math.min(1, right[i]));
    v.setInt16(o, l < 0 ? l * 0x8000 : l * 0x7fff, true); v.setInt16(o + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    o += 4;
  }
  return buffer;
}
export function readWavHeader(buffer) {
  const v = new DataView(buffer);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  return { riff: tag(0), wave: tag(8), format: v.getUint16(20, true), channels: v.getUint16(22, true), sampleRate: v.getUint32(24, true), bits: v.getUint16(34, true), dataBytes: v.getUint32(40, true) };
}
