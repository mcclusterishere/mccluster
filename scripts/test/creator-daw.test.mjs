/* Creator Studio DAW: the session model's edits, and Floor 4 + Music wired to it through shared routes. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as S from "../../js/creator-daw/session.mjs";
import { openStationRoute } from "../../js/eu-screens/enter.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f) => readFileSync(join(ROOT, f), "utf8");
const MAP = JSON.parse(read("docs/design/equity-uprise-building/production/hq-module-training-map-v1.json"));
const REGISTRY = JSON.parse(read("screens/data/screen-registry-v1.json"));

function withTake(sec = 4) {
  const s = S.emptySession();
  const vocal = s.tracks.find((t) => t.armed);
  return { vocal, ...S.addAudioClip(s, { trackId: vocal.id, startBeat: 4, source: { takeId: "22222222-2222-4222-8222-222222222222" }, durationSec: sec, name: "Take" }) };
}

test("a new project arms a vocal track over a beat track", () => {
  const s = S.emptySession();
  assert.deepEqual(s.tracks.map((t) => t.kind), ["beat", "audio", "pattern", "instrument"]);
  assert.equal(s.tracks.filter((t) => t.armed).length, 1);
  assert.equal(s.tracks.find((t) => t.armed).role, "vocal");
});

test("move snaps to the grid; trimming and splitting never touch the take", () => {
  const { session, clip } = withTake(4);
  let s = S.moveClip(session, clip.id, 5.3);
  assert.equal(s.clips[0].startBeat, 5, "snapped to 1/4 note");
  s = S.setSession(s, { snap: "1/16" });
  s = S.moveClip(s, clip.id, 5.3);
  assert.equal(s.clips[0].startBeat, 5.25);
  const spb = 60 / s.tempo;
  s = S.trimStart(s, clip.id, 6.25);
  const c = s.clips[0];
  assert.ok(Math.abs(c.offsetSec - spb) < 1e-9, "trim start plays later in the take");
  assert.ok(Math.abs(c.startBeat - 6.25) < 1e-9);
  assert.equal(c.sourceSec, 4, "the take's own length is untouched");
  assert.equal(c.source.takeId, "22222222-2222-4222-8222-222222222222");
  s = S.trimEnd(s, clip.id, 7.25);
  assert.ok(Math.abs(s.clips[0].lengthSec - spb) < 1e-9);
  const split = S.splitClip(S.trimEnd(s, clip.id, 9), clip.id, 8);
  const [l, r] = [split.session.clips.find((x) => x.id === split.left), split.session.clips.find((x) => x.id === split.right)];
  assert.ok(Math.abs(l.offsetSec + l.lengthSec - r.offsetSec) < 1e-9, "the right half continues where the left half stops");
  assert.equal(r.startBeat, 8);
  assert.throws(() => S.splitClip(s, clip.id, 100), /outside/);
  assert.equal(S.deleteClip(s, clip.id).clips.length, 0);
});

test("undo and redo walk whole-session history", () => {
  const { session, clip } = withTake();
  const h = new S.History(session);
  h.push(S.moveClip(h.present, clip.id, 8));
  h.push(S.setTrack(h.present, h.present.tracks[0].id, { volumeDb: -6 }));
  assert.equal(h.present.tracks[0].volumeDb, -6);
  h.undo(); assert.equal(h.present.tracks[0].volumeDb, 0);
  h.undo(); assert.equal(h.present.clips[0].startBeat, 4);
  h.redo(); assert.equal(h.present.clips[0].startBeat, 8);
  assert.equal(h.canRedo, true);
  h.push(S.deleteClip(h.present, clip.id));
  assert.equal(h.canRedo, false, "a new edit clears redo");
});

test("mute and solo decide what is heard; the mixer clamps levels and pan", () => {
  let s = S.emptySession();
  const [beat, vocal] = s.tracks;
  assert.equal(S.audible(s).size, 4);
  s = S.setTrack(s, vocal.id, { solo: true });
  assert.deepEqual([...S.audible(s)], [vocal.id]);
  s = S.setTrack(s, vocal.id, { mute: true });
  assert.equal(S.audible(s).size, 0, "a muted solo is silent");
  s = S.setTrack(s, beat.id, { volumeDb: 40, pan: -3, eq: { midDb: 3 }, comp: { on: true } });
  const b = s.tracks[0];
  assert.deepEqual([b.volumeDb, b.pan, b.eq.midDb, b.eq.lowDb, b.comp.on], [6, -1, 3, 0, true]);
  assert.equal(S.dbToGain(-60), 0); assert.ok(Math.abs(S.dbToGain(-6) - 0.501) < 0.001);
});

test("patterns and piano roll notes toggle on the shared pattern", () => {
  let s = S.emptySession();
  const p = s.patterns[0];
  s = S.toggleStep(s, p.id, p.rows[0].id, 0);
  s = S.toggleNote(s, p.id, 60, 4);
  assert.equal(s.patterns[0].rows[0].steps[0], 1);
  assert.deepEqual(s.patterns[0].notes, [{ pitch: 60, startStep: 4, lengthSteps: 1, velocity: 0.8 }]);
  s = S.toggleNote(s, p.id, 60, 4);
  assert.equal(s.patterns[0].notes.length, 0);
  const { session } = S.addPatternClip(s, { trackId: s.tracks[2].id, startBeat: 4, patternId: p.id });
  assert.equal(S.clipBeats(session, session.clips[0]), 4, "one bar of 4/4");
});

test("stereo WAV export: RIFF/WAVE, 2 channels, 16-bit, the right number of frames", () => {
  const frames = 4410;
  const L = new Float32Array(frames).map((_, i) => Math.sin(i / 10));
  const R = new Float32Array(frames).fill(2);
  const buf = S.encodeWav(L, R, 44100);
  const h = S.readWavHeader(buf);
  assert.deepEqual([h.riff, h.wave, h.format, h.channels, h.sampleRate, h.bits, h.dataBytes], ["RIFF", "WAVE", 1, 2, 44100, 16, frames * 4]);
  assert.equal(new DataView(buf).getInt16(46, true), 0x7fff, "clipped, not wrapped");
});

test("Floor 4: every anchor in the asset map opens a Music or Creator Studio feature; no mix-station anchor exists", () => {
  const csv = read("docs/design/equity-uprise-building/production/hq-interior-v2/source/asset-map.csv").trim().split("\n").slice(1).filter((l) => l.startsWith("4,"));
  const anchors = csv.map((l) => l.split(",")[1].replace(/"/g, ""));
  assert.deepEqual(anchors, ["4.1", "4.2", "4.3", "4.4", "4.5", "4.6", "4.7", "4.8"]);
  assert.ok(!csv.some((l) => /MIX/i.test(l)), "no separate mix station in the current model");
  const byAnchor = new Map(MAP.stations.filter((s) => s.floor === "F4" && s.wiring.state === "wired").map((s) => [s.interior.anchor, s]));
  for (const a of anchors) assert.ok(byAnchor.has(a), `anchor ${a} has a wired station`);
  assert.equal(byAnchor.get("4.4").id, "f4-recording-room");
  assert.equal(byAnchor.get("4.4").interior.asset_id, "VOCAL_RIG");
  assert.equal(byAnchor.get("4.5").wiring.step, "arrange", "the edit desk owns arrangement and the mixer");
  assert.equal(byAnchor.get("4.2").wiring.kind, "music_catalog");
  assert.equal(byAnchor.get("4.7").wiring.kind, "release_control");
  assert.equal(byAnchor.get("4.1").wiring.step, "listen");
  assert.equal(byAnchor.get("4.3").wiring.step, "archive");
  assert.equal(byAnchor.get("4.6").wiring.step, "brand");
  assert.equal(byAnchor.get("4.8").wiring.step, "setup");
});

test("the 3D screens at the vocal rig and the edit desk open the same station routes the mobile cards link to", () => {
  for (const [screenId, station] of [["SCR-F4-RECORDING-MONITOR-01", "f4-recording-room"], ["SCR-F4-EDIT-DISPLAY-01", "f4-edit-desk"], ["SCR-F4-DISPLAY-LISTEN", "f4-listening-wall"], ["SCR-F4-FLOOR-CONTROL-01", "f4-release-control"]]) {
    const st = MAP.stations.find((s) => s.id === station);
    assert.equal(st.screen, screenId);
    const screen = REGISTRY.screens.find((s) => s.screen_id === screenId);
    const out = openStationRoute(st.wiring.route, { screen, mode: "WORKPLACE", src: "demo", navigate: false, base: "/", loc: { href: "https://s.test/screens/building.html", pathname: "/screens/building.html", search: "" } });
    const u = new URL(out.url, "https://s.test");
    assert.equal(`${u.pathname}?id=${u.searchParams.get("id")}`, st.wiring.route);
  }
});

test("shared routes: Creator Studio opens the DAW by project; the station page mounts the same component; Music lists creator releases", () => {
  const creator = read("creator.html");
  assert.match(creator, /js\/creator-daw\/creator-entry\.mjs/);
  assert.match(creator, /<a href="creator\.html" aria-current="page">Creator Studio<\/a>/, "Creator Studio is in Music's own navigation");
  assert.match(read("js/creator-daw/creator-entry.mjs"), /mountDaw\(host, \{ projectId: project/);
  assert.match(read("js/hq/hq-station.mjs"), /import\("\.\.\/creator-daw\/daw\.mjs"\)/);
  assert.match(read("js/listen.js"), /creator_tracks\?status=eq\.published/);
  const daw = read("js/creator-daw/daw.mjs");
  assert.ok(!/getUserMedia/.test(daw), "the interface never opens the microphone itself; only the engine does, from Record or Monitor");
  const engine = read("js/creator-daw/engine.mjs");
  assert.equal((engine.match(/getUserMedia\(/g) || []).length, 1, "one place opens the microphone");
  assert.match(engine, /async openInput\(/);
});

test("the DAW stylesheet keeps the phone-first rules", () => {
  const css = read("css/creator-daw.css");
  assert.ok(!/@media[^{]*max-width/.test(css), "min-width queries only");
  assert.match(css, /font-size:\s*max\(16px/);
  assert.match(css, /overflow-x:\s*auto/, "wide editors scroll inside their own box");
});
