// The McCluster Studio executor as the node agent sees it: health and
// readiness on loopback, only video.generate/studio.episode.local accepted,
// an episode or a prompt required, one render at a time (429 while busy),
// a drafted episode when only a prompt comes in, a small summary result,
// and the capability manifest entry the node agent merges.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STUDIO_IMPLEMENTATION, createStudioExecutor, summarize } from '../src/compute/studio-executor.mjs';
import { validateCapabilityManifest } from '../src/compute/protocol.mjs';
import { CONFIG_DEFAULTS } from '../src/studio/tools.mjs';

const manifestFor = (episode) => ({
  schema: 'mccluster-studio-run/1',
  episode: { id: episode.id, title: episode.title || episode.id, fps: 24, size: [1920, 1080] },
  machine: { name: 'test-box', role: 'hp' },
  wall_s: 1.5,
  complete: true,
  shots: [{ id: 'a', cached: false, engine: 'eevee', smooth: 'rife', sharpen: 'realesrgan', encoder: 'h264_amf', voice_engines: ['kokoro'] }],
  output: { video: '/work/ep/out/ep.mp4', srt: '/work/ep/out/ep.srt', duration_s: 12.5 }
});

async function start(options) {
  const work = mkdtempSync(join(tmpdir(), 'studio-exec-'));
  // Tool paths that do not exist, so the machine running the tests never matters.
  const config = { ...CONFIG_DEFAULTS, work_dir: work, tools: { blender: join(work, 'no-blender'), ffmpeg: join(work, 'no-ffmpeg') } };
  const server = createStudioExecutor({ config, prepare: async () => ({ config }), ...options });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body, method = body ? 'POST' : 'GET') => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
  };
  return { call, work, close: () => { server.close(); rmSync(work, { recursive: true, force: true }); } };
}

const execute = (input, extra = {}) => ({ capability: 'video.generate', implementation: STUDIO_IMPLEMENTATION, input, ...extra });

test('health is always up; ready says which tools are missing', async () => {
  const s = await start({});
  try {
    assert.deepEqual((await s.call('/health')).body, { ok: true, busy: false, implementation: STUDIO_IMPLEMENTATION });
    const ready = await s.call('/ready');
    assert.equal(ready.status, 503);
    assert.deepEqual(ready.body.missing, ['blender', 'ffmpeg']);
    assert.equal((await s.call('/nope')).status, 404);
  } finally { s.close(); }
});

test('only the studio implementation is accepted, and it needs an episode or a prompt', async () => {
  const s = await start({ render: async () => { throw new Error('should not render'); } });
  try {
    const wrong = await s.call('/execute', execute({ prompt: 'x' }, { implementation: 'other.local' }));
    assert.equal(wrong.status, 400);
    assert.equal(wrong.body.code, 'STUDIO_WRONG_IMPLEMENTATION');
    const empty = await s.call('/execute', execute({ prompt: '   ' }));
    assert.equal(empty.status, 400);
    assert.equal(empty.body.code, 'STUDIO_INPUT_REQUIRED');
  } finally { s.close(); }
});

test('an episode renders with assets locked to the assets folder and returns a small summary', async () => {
  let seen = null;
  const s = await start({ render: async (episode, options) => { seen = options; return manifestFor(episode); } });
  try {
    const res = await s.call('/execute', execute({ episode: { id: 'ep' }, shots: ['a'] }));
    assert.equal(res.status, 200);
    assert.equal(seen.assetRoot, join(s.work, 'assets'));
    assert.equal(seen.episodeDir, seen.assetRoot);
    assert.deepEqual(seen.shots, ['a']);
    assert.equal(res.body.video_path, '/work/ep/out/ep.mp4');
    assert.equal(res.body.duration_seconds, 12.5);
    assert.deepEqual(res.body.shots[0], { id: 'a', cached: false, engine: 'eevee', smooth: 'rife', sharpen: 'realesrgan', encoder: 'h264_amf', voices: ['kokoro'] });
    assert.equal(res.body.drafted_from_prompt, undefined);
  } finally { s.close(); }
});

test('a prompt alone is drafted by the local model first, and a second request while busy gets 429', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let writeArgs = null;
  const s = await start({
    write: async (prompt, options) => { writeArgs = { prompt, options }; return { episode: { id: 'drafted' }, model: 'qwen3.8b.local', attempts: 1 }; },
    render: async (episode) => { await gate; return manifestFor(episode); }
  });
  try {
    const first = s.call('/execute', execute({ prompt: 'two friends lose a key', minutes: 50 }));
    await new Promise((r) => setTimeout(r, 50));
    const second = await s.call('/execute', execute({ prompt: 'another' }));
    assert.equal(second.status, 429);
    assert.equal(second.body.code, 'STUDIO_BUSY');
    release();
    const done = await first;
    assert.equal(done.status, 200);
    assert.equal(writeArgs.prompt, 'two friends lose a key');
    assert.equal(writeArgs.options.minutes, 10, 'minutes are capped');
    assert.equal(writeArgs.options.url, CONFIG_DEFAULTS.adapter_url);
    assert.deepEqual(done.body.drafted_from_prompt, { model: 'qwen3.8b.local', attempts: 1 });
    assert.equal((await s.call('/health')).body.busy, false);
  } finally { s.close(); }
});

test('episode errors come back as 400 with the field path', async () => {
  const s = await start({ render: async () => { throw Object.assign(new Error('shots[0].camera: bad'), { name: 'EpisodeError', code: 'STUDIO_EPISODE_INVALID' }); } });
  try {
    const res = await s.call('/execute', execute({ episode: { id: 'ep' } }));
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'STUDIO_EPISODE_INVALID');
    assert.match(res.body.error, /shots\[0\]\.camera/);
  } finally { s.close(); }
});

test('summarize keeps the result small and the capability entry is valid for the node agent', () => {
  const summary = summarize(manifestFor({ id: 'ep' }), { extra: 1 });
  assert.ok(JSON.stringify(summary).length < 2000);
  assert.equal(summary.extra, 1);
  const fragment = JSON.parse(readFileSync(new URL('../node-manifests/studio-capability.json', import.meta.url), 'utf8'));
  const [entry] = validateCapabilityManifest(fragment.capabilities);
  assert.equal(entry.capability, 'video.generate');
  assert.equal(entry.implementation, STUDIO_IMPLEMENTATION);
  assert.equal(entry.max_concurrency, 1);
  const owner = JSON.parse(readFileSync(new URL('../node-manifests/owner-windows-gpu.json', import.meta.url), 'utf8'));
  const merged = validateCapabilityManifest([...(owner.capabilities || owner), ...fragment.capabilities]);
  assert.ok(merged.some((c) => c.implementation === STUDIO_IMPLEMENTATION));
});

test('the studio executor port is not used by any other node executor manifest', () => {
  const dir = new URL('../node-manifests/', import.meta.url);
  const ports = (text) => [...text.matchAll(/127\.0\.0\.1:(\d+)/g)].map((m) => m[1]);
  const studio = new Set(ports(readFileSync(new URL('studio-capability.json', dir), 'utf8')));
  assert.deepEqual([...studio], ['4793']);
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'studio-capability.json')) {
    for (const port of ports(readFileSync(new URL(name, dir), 'utf8'))) assert.ok(!studio.has(port), `${name} also uses port ${port}`);
  }
});
