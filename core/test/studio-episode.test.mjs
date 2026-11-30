// McCluster Studio episode record: validation with the field path in every
// error, defaults, shot selection, timing from measured voice lengths, mouth
// tracks and captions straight from the plan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEMO_EPISODE } from '../src/studio/cli.mjs';
import { DEFAULTS, EPISODE_SCHEMA, EpisodeError, mouthTracks, normalizeEpisode, planShot, selectShots, speakerAt } from '../src/studio/episode.mjs';
import { episodeCues, toScript, toSrt, toVtt, wrapCaption } from '../src/studio/captions.mjs';

const tiny = () => ({
  id: 'tiny',
  cast: [{ id: 'ava', name: 'Ava' }, { id: 'ben', name: 'Ben', voice: 'am_michael' }],
  shots: [
    { id: 'a', camera: 'wide', lines: [{ who: 'ava', text: 'Hello there.' }, { who: 'ben', text: 'Hi.' }] },
    { id: 'b', camera: 'over:ava>ben', move: 'push_in', lines: [{ who: 'ben', text: 'Where is the key?' }] },
    { id: 'c', camera: 'top', duration_s: 2 }
  ]
});

test('the bundled demo episode is valid and uses every camera kind it needs', () => {
  const episode = normalizeEpisode(JSON.parse(readFileSync(DEMO_EPISODE, 'utf8')));
  assert.equal(episode.schema, EPISODE_SCHEMA);
  assert.equal(episode.id, 'demo-lost-key');
  assert.equal(episode.shots.length, 8);
  assert.deepEqual(new Set(episode.shots.map((s) => s.camera.kind)), new Set(['wide', 'close', 'over', 'medium', 'low']));
});

test('defaults fill in sizes, rates, voices, colours and shot ids', () => {
  const raw = tiny();
  delete raw.shots[2].id;
  const episode = normalizeEpisode(raw);
  assert.equal(episode.fps, 24);
  assert.equal(episode.render_fps, 12);
  assert.deepEqual(episode.render_size, DEFAULTS.render_size);
  assert.deepEqual(episode.final_size, DEFAULTS.final_size);
  assert.equal(episode.cast[0].voice, 'af_heart');
  assert.equal(episode.cast[1].voice, 'am_michael');
  assert.match(episode.cast[0].color, /^#[0-9a-f]{6}$/);
  assert.equal(episode.shots[2].id, 'sh003');
  assert.deepEqual(episode.shots[1].camera, { kind: 'over', from: 'ava', subject: 'ben' });
  assert.equal(episode.shots[0].lines[0].id, 'l01');
});

test('mistakes name the field they are in', () => {
  const cases = [
    [(r) => { r.id = 'Has Spaces'; }, /^id:/],
    [(r) => { r.fps = 25; }, /^render_fps:/],
    [(r) => { r.shots[0].camera = 'close:zed'; }, /^shots\[0\]\.camera:/],
    [(r) => { r.shots[1].camera = 'over:ava>ava'; }, /^shots\[1\]\.camera:/],
    [(r) => { r.shots[0].lines[0].who = 'zed'; }, /^shots\[0\]\.lines\[0\]\.who:/],
    [(r) => { r.shots[0].move = 'spin'; }, /^shots\[0\]\.move:/],
    [(r) => { r.shots[0].cast = ['ava']; }, /ben speaks but is not in this shot's cast/],
    [(r) => { r.shots[0].still = { image: 'https://example.com/a.png' }; }, /not a web address/],
    [(r) => { r.render_size = [1281, 720]; }, /even numbers/],
    [(r) => { r.cast[0].color = 'red'; }, /^cast\[0\]\.color:/],
    [(r) => { r.schema = 'other/1'; }, /^schema:/]
  ];
  for (const [mutate, pattern] of cases) {
    const raw = tiny();
    mutate(raw);
    assert.throws(() => normalizeEpisode(raw), (error) => error instanceof EpisodeError && error.status === 400 && pattern.test(error.message), String(pattern));
  }
});

test('selectShots keeps episode order and refuses unknown ids', () => {
  const episode = normalizeEpisode(tiny());
  assert.deepEqual(selectShots(episode, ['c', 'a']).map((s) => s.id), ['a', 'c']);
  assert.equal(selectShots(episode, []).length, 3);
  assert.throws(() => selectShots(episode, ['zz']), /unknown shot zz/);
});

test('planShot lays lines out from measured lengths, with lead-in, gap and hold', () => {
  const episode = normalizeEpisode(tiny());
  const plan = planShot(episode.shots[0], episode, { l01: 1.5, l02: 0.5 });
  assert.equal(plan.lines[0].start_s, DEFAULTS.lead_in_s);
  assert.equal(plan.lines[0].end_s, 1.9);
  assert.equal(plan.lines[1].start_s, 2.2);
  assert.equal(plan.lines[1].end_s, 2.7);
  assert.ok(plan.lines.every((l) => l.measured));
  // 2.7 s of speech + 0.8 s hold = 3.5 s = 42 render frames at 12 fps, doubled to 84.
  assert.equal(plan.render_frames, 42);
  assert.equal(plan.final_frames, 84);
  assert.equal(plan.factor, 2);
  assert.equal(plan.duration_s, 3.5);
  assert.equal(speakerAt(plan, 12, 12), 'ava');
  assert.equal(speakerAt(plan, 1, 12), null);
});

test('planShot estimates unmeasured lines and honours a silent shot duration', () => {
  const episode = normalizeEpisode(tiny());
  const estimated = planShot(episode.shots[1], episode, {});
  assert.equal(estimated.lines[0].measured, false);
  assert.ok(estimated.duration_s > 2);
  const silent = planShot(episode.shots[2], episode, {});
  assert.equal(silent.lines.length, 0);
  assert.equal(silent.duration_s, 2);
  assert.equal(silent.render_frames, 24);
});

test('mouthTracks follow the loudness envelope and close after each line', () => {
  const episode = normalizeEpisode(tiny());
  const plan = planShot(episode.shots[0], episode, { l01: 1, l02: 0.5 });
  const tracks = mouthTracks(plan, { l01: [0, 1, 0.5] }, 12);
  const ava = tracks.ava;
  const first = Math.round(plan.lines[0].start_s * 12);
  assert.deepEqual(ava[0], [first, 0]);
  assert.deepEqual(ava[1], [first + 1, 1]);
  assert.deepEqual(ava[2], [first + 2, 0.5]);
  assert.deepEqual(ava.at(-1)[1], 0);
  assert.ok(tracks.ben.length > 2, 'an unmeasured line still moves the mouth');
  assert.ok(tracks.ben.every(([, v]) => v >= 0 && v <= 1));
});

test('captions come from the plan with correct stamps, wrapping and speaker names', () => {
  assert.equal(wrapCaption('short line'), 'short line');
  const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen';
  assert.ok(wrapCaption(long).split('\n').length <= 2);
  const episode = normalizeEpisode(tiny());
  const a = planShot(episode.shots[0], episode, { l01: 1, l02: 0.5 });
  const b = planShot(episode.shots[1], episode, { l01: 1 });
  const cues = episodeCues([{ offset_s: 0, plan: a }, { offset_s: a.duration_s, plan: b }], episode.cast, { speakerNames: true });
  assert.equal(cues.length, 3);
  assert.equal(cues[2].text, 'Ben: Where is the key?');
  assert.equal(cues[2].start_s, a.duration_s + DEFAULTS.lead_in_s);
  const srt = toSrt(cues);
  assert.match(srt, /^1\n00:00:00,400 --> 00:00:01,400\nAva: Hello there\.\n/);
  assert.match(toVtt(cues), /^WEBVTT\n\n00:00:00\.400 --> 00:00:01\.400\n/);
  const script = toScript(episode);
  assert.match(script, /^tiny\n\n\[sc01\]\nAVA: Hello there\.\nBEN: Hi\.\n/);
});
