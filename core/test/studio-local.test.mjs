// McCluster Studio on one machine: the overnight queue, the local model
// helpers (loopback only, one retry with the validation error), ComfyUI
// workflow filling, asset paths kept inside the assets folder, the Blender
// shot spec and the finishing methods each machine picks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fillWorkflow, firstImage } from '../src/studio/accent.mjs';
import { mouthTracks, normalizeEpisode, planShot } from '../src/studio/episode.mjs';
import { assertLoopback, checkShot, writeEpisode } from '../src/studio/local-ai.mjs';
import { plannedMethods, resolveAsset, shotSpec } from '../src/studio/pipeline.mjs';
import { addJob, listJobs, runQueue, untilTime } from '../src/studio/queue.mjs';
import { CONFIG_DEFAULTS } from '../src/studio/tools.mjs';

const scratch = () => mkdtempSync(join(tmpdir(), 'studio-local-'));
const episodeRaw = () => ({
  id: 'ep',
  cast: [{ id: 'ava' }, { id: 'ben' }, { id: 'cy' }],
  shots: [{ id: 'a', camera: 'close:ava', cast: ['ava', 'ben'], lines: [{ who: 'ava', text: 'Hi.' }] }]
});

test('the queue runs jobs in order, records results and requeues a crashed run', async () => {
  const root = scratch();
  try {
    const file = join(root, 'ep.json');
    writeFileSync(file, '{}');
    const first = addJob(root, { episode: file, note: 'first' });
    await new Promise((r) => setTimeout(r, 5));
    const second = addJob(root, { episode: file, shots: ['a'] });
    assert.throws(() => addJob(root, { episode: join(root, 'missing.json') }), /not found/);
    // A job left in running/ by a crash goes back to pending/.
    const crashed = { id: 'zz-crashed', episode: file };
    writeFileSync(join(root, 'running', 'zz-crashed.json'), JSON.stringify(crashed));
    const seen = [];
    const result = await runQueue(root, async (job) => {
      seen.push(job.id);
      if (job.shots) throw Object.assign(new Error('render broke'), { code: 'X' });
      return { complete: true, output: { video: 'v.mp4' }, wall_s: 1 };
    });
    assert.equal(result.ran, 3);
    assert.deepEqual(seen, [first.id, second.id, 'zz-crashed']);
    const jobs = listJobs(root);
    assert.equal(jobs.pending.length, 0);
    assert.equal(jobs.running.length, 0);
    assert.equal(jobs.done.length, 2);
    assert.equal(jobs.failed[0].error.message, 'render broke');
    assert.equal(jobs.done.find((j) => j.id === first.id).result.video, 'v.mp4');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the queue stops at the time limit and refuses a second runner', async () => {
  const root = scratch();
  try {
    const file = join(root, 'ep.json');
    writeFileSync(file, '{}');
    addJob(root, { episode: file });
    const stopped = await runQueue(root, async () => { throw new Error('should not run'); }, { until: new Date(0) });
    assert.equal(stopped.ran, 0);
    writeFileSync(join(root, 'runner.lock'), JSON.stringify({ pid: process.pid }));
    const busy = await runQueue(root, async () => ({}));
    assert.deepEqual(busy, { ran: 0, busy: true });
    const at = untilTime('07:00', new Date(2026, 10, 30, 23, 0));
    assert.equal(at.getDate(), 1);
    assert.equal(at.getHours(), 7);
    assert.throws(() => untilTime('7am'), /06:30/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('local AI must be on this machine', () => {
  assert.equal(assertLoopback('http://127.0.0.1:4790/'), 'http://127.0.0.1:4790');
  assert.equal(assertLoopback('http://localhost:8188'), 'http://localhost:8188');
  for (const bad of ['http://10.0.0.5:4790', 'https://127.0.0.1:4790', 'http://127.0.0.1.example.com:80', 'http://127.0.0.1']) {
    assert.throws(() => assertLoopback(bad), /on this machine/, bad);
  }
});

test('writeEpisode retries once with the validation error, then normalises', async () => {
  const prompts = [];
  const replies = [
    '{"id":"x","cast":[{"id":"ava","name":"Ava"}],"shots":[{"camera":"close:zed","lines":[{"who":"ava","text":"Hi"}]}]}',
    '```json\n{"id":"Rainy Day!","title":"Rainy Day","cast":[{"id":"ava","name":"Ava"}],"shots":[{"camera":"wide","lines":[{"who":"ava","text":"It is raining."}]}]}\n```'
  ];
  const chat = async ({ implementation, input }) => { prompts.push(input.prompt); return { content: replies.shift(), model: implementation }; };
  const out = await writeEpisode('a rainy day', { url: 'http://127.0.0.1:4790', chat });
  assert.equal(out.attempts, 2);
  assert.equal(out.episode.id, 'rainy-day');
  assert.equal(out.model, 'qwen3.8b.local');
  assert.match(prompts[1], /rejected: .*shots\[0\]\.camera/);
  const never = async () => ({ content: 'no json here' });
  await assert.rejects(writeEpisode('x', { url: 'http://127.0.0.1:4790', chat: never }), /could not write a valid episode/);
});

test('checkShot sends small frames to the vision model and keeps only real issues', async () => {
  const dir = scratch();
  try {
    const frame = join(dir, 'f.jpg');
    writeFileSync(frame, Buffer.from([0xff, 0xd8, 0xff]));
    const episode = normalizeEpisode(episodeRaw());
    let sent = null;
    const chat = async ({ input }) => { sent = input; return { content: '{"ok": false, "issues": ["Ben is cut off", ""]}' }; };
    const result = await checkShot(episode.shots[0], [frame, frame], { url: 'http://127.0.0.1:4790', chat, castNames: new Map([['ava', 'Ava']]) });
    assert.equal(sent.messages[0].images.length, 2);
    assert.match(sent.messages[0].content, /2 character\(s\) \(Ava, ben\)/);
    assert.deepEqual(result, { shot_id: 'a', ok: false, issues: ['Ben is cut off'], model: 'qwen3-vl.8b.local' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('ComfyUI workflows get the prompt, negative and a numeric seed', () => {
  const workflow = { 3: { inputs: { seed: '{{seed}}', text: 'style, {{prompt}}' } }, 4: { inputs: { text: '{{negative}}' } } };
  const filled = fillWorkflow(workflow, { prompt: 'a red door', negative: 'blurry', seed: 42 });
  assert.equal(filled[3].inputs.seed, 42);
  assert.equal(filled[3].inputs.text, 'style, a red door');
  assert.equal(filled[4].inputs.text, 'blurry');
  assert.equal(workflow[3].inputs.seed, '{{seed}}', 'the saved workflow is not changed');
  assert.throws(() => fillWorkflow({ a: 1 }, { prompt: 'x' }), /placeholder/);
  assert.deepEqual(firstImage({ outputs: { 9: { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } } }).filename, 'a.png');
  assert.equal(firstImage({ outputs: {} }), null);
});

test('episode files must stay inside the assets folder when one is set', () => {
  const root = scratch();
  try {
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'assets', 'still.png'), '');
    writeFileSync(join(root, 'secret.txt'), '');
    assert.equal(resolveAsset('still.png', { baseDir: join(root, 'assets'), assetRoot: join(root, 'assets') }), join(root, 'assets', 'still.png'));
    assert.throws(() => resolveAsset('../secret.txt', { baseDir: join(root, 'assets'), assetRoot: join(root, 'assets') }), /outside the studio assets folder/);
    assert.throws(() => resolveAsset(join(root, 'secret.txt'), { assetRoot: join(root, 'assets') }), /outside/);
    assert.equal(resolveAsset('secret.txt', { baseDir: root }), join(root, 'secret.txt'));
    assert.throws(() => resolveAsset('gone.png', { baseDir: root }), /not found/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('shotSpec gives Blender only the shot cast, the camera and the speaking ranges', () => {
  const episode = normalizeEpisode(episodeRaw());
  const shot = episode.shots[0];
  const plan = planShot(shot, episode, { l01: 1 });
  const spec = shotSpec(episode, shot, plan, mouthTracks(plan, {}, 12), { out: 'frames', engine: 'eevee', samples: 16 });
  assert.equal(spec.frames, plan.render_frames);
  assert.deepEqual(spec.size, [1280, 720]);
  assert.deepEqual(spec.cast.map((c) => c.id), ['ava', 'ben']);
  assert.deepEqual(spec.camera, { kind: 'close', subject: 'ava' });
  assert.deepEqual(spec.speaking, [[5, 17, 'ava']]);
  assert.equal(spec.seed, shotSpec(episode, shot, plan, {}, { out: 'x' }).seed, 'the same shot always gets the same seed');
});

test('each machine picks the finishing it can actually run', () => {
  const episode = normalizeEpisode(episodeRaw());
  const config = { ...CONFIG_DEFAULTS };
  assert.deepEqual(plannedMethods(episode, { config, tools: { rife: 'r', rife_model: 'm', realesrgan: 'e' } }), { factor: 2, smooth: 'rife', sharpen: 'realesrgan' });
  assert.deepEqual(plannedMethods(episode, { config, tools: {} }), { factor: 2, smooth: 'duplicate', sharpen: 'lanczos' });
  assert.deepEqual(plannedMethods(episode, { config: { ...config, fallback_smooth: 'blend' }, tools: { rife: 'r' } }), { factor: 2, smooth: 'blend', sharpen: 'lanczos' });
  const same = normalizeEpisode({ ...episodeRaw(), fps: 24, render_fps: 24 });
  assert.equal(plannedMethods(same, { config, tools: {} }).smooth, 'none');
});
