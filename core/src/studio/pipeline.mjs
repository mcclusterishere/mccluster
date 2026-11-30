// The studio pipeline: episode JSON in, finished mp4 + captions out, all on
// this machine. Each shot goes voices -> timing -> Blender -> smoothing (RIFE)
// -> sharpening (Real-ESRGAN) -> mp4, and every stage leaves a stamp so an
// interrupted overnight run picks up where it stopped. Shots can be split
// across machines with `shots`, then copied into one work folder and joined
// with assembleEpisode.

import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelope, mixAt, readWav, writeWav, SAMPLE_RATE } from './audio.mjs';
import { episodeCues, toScript, toSrt, toVtt } from './captions.mjs';
import { mouthTracks, normalizeEpisode, planShot, selectShots } from './episode.mjs';
import { speakLines } from './tts.mjs';
import {
  assembleArgs, blenderArgs, concatList, encodeShotArgs, loadConfig, normalizeVoiceArgs,
  pickEncoder, realesrganArgs, resolveTools, rifeArgs, run, StudioToolError
} from './tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const BLENDER_SCRIPT = join(HERE, '..', '..', 'studio', 'blender', 'build_shot.py');

export function hash(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex').slice(0, 20);
}

function readJson(file, fallback = null) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}
function countFiles(dir, ext) {
  try { return readdirSync(dir).filter((f) => f.toLowerCase().endsWith(ext)).length; } catch { return 0; }
}
function freshDir(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}
function seconds(start) { return Math.round((Date.now() - start) / 100) / 10; }

let scriptHashCache = null;
function blenderScriptHash() {
  if (!scriptHashCache) scriptHashCache = hash(readFileSync(BLENDER_SCRIPT, 'utf8'));
  return scriptHashCache;
}

// Files an episode points at (stills, accent workflows, music) resolve next
// to the episode file. When assetRoot is set (the node executor sets it),
// they must stay inside it, so a task from the network cannot read other files.
export function resolveAsset(file, { baseDir, assetRoot } = {}) {
  const full = isAbsolute(file) ? resolve(file) : resolve(baseDir || assetRoot || process.cwd(), file);
  if (assetRoot) {
    const rel = relative(resolve(assetRoot), full);
    if (rel.startsWith('..') || isAbsolute(rel) || rel.split(sep).includes('..')) {
      throw new StudioToolError(`asset ${file} is outside the studio assets folder`, { code: 'STUDIO_ASSET_OUTSIDE_ROOT' });
    }
  }
  if (!existsSync(full)) throw new StudioToolError(`asset not found: ${file}`, { code: 'STUDIO_ASSET_MISSING' });
  return full;
}

export function makeLogger(file, sink = (e) => process.stdout.write(JSON.stringify(e) + '\n')) {
  return (event) => {
    const line = { at: new Date().toISOString(), ...event };
    if (file) { try { mkdirSync(dirname(file), { recursive: true }); appendFileSync(file, JSON.stringify(line) + '\n'); } catch { /* logging never stops a render */ } }
    sink(line);
  };
}

// Everything Blender needs for one shot. Pure, so it is tested directly.
export function shotSpec(episode, shot, plan, tracks, { out, engine, samples, still }) {
  const fps = episode.render_fps;
  const present = new Set(shot.cast);
  return {
    frames: plan.render_frames,
    fps,
    size: episode.render_size,
    out,
    engine,
    samples,
    style: episode.style,
    set: shot.set,
    cast: episode.cast.filter((c) => present.has(c.id)),
    camera: shot.camera,
    move: shot.move,
    mouth: tracks,
    speaking: plan.lines.map((l) => [Math.round(l.start_s * fps), Math.round(l.end_s * fps), l.who]),
    still: still || null,
    seed: parseInt(hash(`${episode.id}/${shot.id}`).slice(0, 6), 16)
  };
}

export async function prepareContext(options = {}) {
  const config = options.config || loadConfig({ path: options.configPath });
  const tools = options.tools || resolveTools(config);
  const missing = ['ffmpeg', 'blender'].filter((t) => !tools[t]);
  if (missing.length && !options.allowMissing) {
    throw new StudioToolError(`missing ${missing.join(' and ')}; run the studio setup for this machine first`, { code: 'STUDIO_TOOL_MISSING' });
  }
  const encoder = options.encoder || (tools.ffmpeg ? await pickEncoder(tools.ffmpeg, config.encoder) : 'libx264');
  return { config, tools, encoder };
}

async function voiceStage(episode, shot, epDir, ctx, log) {
  const castById = new Map(episode.cast.map((c) => [c.id, c]));
  const order = ctx.config.tts;
  const voices = {};
  const todo = [];
  for (const line of shot.lines) {
    const member = castById.get(line.who);
    const key = hash({ text: line.text, voice: member.voice, speed: member.speed, order });
    const base = join(epDir, 'voices', shot.id, line.id);
    const stamp = readJson(`${base}.json`);
    if (stamp?.key === key && existsSync(`${base}.wav`)) { voices[line.id] = stamp; continue; }
    todo.push({ id: line.id, text: line.text, voice: member.voice, speed: member.speed, raw: `${base}.raw.wav`, base, key });
  }
  if (todo.length) {
    for (const job of todo) rmSync(job.raw, { force: true });
    const engines = await speakLines(todo, { tools: ctx.tools, order, log, signal: ctx.signal });
    for (const job of todo) {
      await run(ctx.tools.ffmpeg, normalizeVoiceArgs(job.raw, `${job.base}.wav`), { timeoutMs: 120000, signal: ctx.signal });
      const wav = readWav(readFileSync(`${job.base}.wav`));
      const stamp = { key: job.key, engine: engines.get(job.id), seconds: Math.round(wav.seconds * 1000) / 1000 };
      writeJson(`${job.base}.json`, stamp);
      rmSync(job.raw, { force: true });
      voices[job.id] = stamp;
    }
  }
  return voices;
}

function planStage(episode, shot, voices, epDir, dir) {
  const durations = Object.fromEntries(Object.entries(voices).map(([id, v]) => [id, v.seconds]));
  const plan = planShot(shot, episode, durations);
  const envelopes = {};
  const placed = [];
  for (const line of plan.lines) {
    const wavFile = join(epDir, 'voices', shot.id, `${line.id}.wav`);
    if (!existsSync(wavFile)) continue;
    const wav = readWav(readFileSync(wavFile));
    placed.push({ start_s: line.start_s, samples: wav.samples });
    // Silent stand-ins have no envelope; mouths then flap at a steady beat.
    if (voices[line.id]?.engine !== 'silent') envelopes[line.id] = envelope(wav.samples, wav.sampleRate, episode.render_fps);
  }
  const tracks = mouthTracks(plan, envelopes, episode.render_fps);
  writeFileSync(join(dir, 'shot.wav'), writeWav(mixAt(plan.duration_s, placed, SAMPLE_RATE), SAMPLE_RATE));
  const voiceEngines = [...new Set(Object.values(voices).map((v) => v.engine))];
  writeJson(join(dir, 'plan.json'), { ...plan, voice_engines: voiceEngines });
  return { plan, tracks, voiceEngines };
}

// Decide up front which smoothing and sharpening this machine will use.
export function plannedMethods(episode, ctx) {
  const factor = episode.fps / episode.render_fps;
  const t = ctx.tools;
  const smooth = factor === 1 ? 'none'
    : (ctx.config.smooth === 'rife' && t.rife && t.rife_model) ? 'rife'
      : (ctx.config.fallback_smooth === 'blend' ? 'blend' : 'duplicate');
  const sharpen = (ctx.config.sharpen === 'realesrgan' && t.realesrgan) ? 'realesrgan' : 'lanczos';
  return { factor, smooth, sharpen };
}

async function renderShotFrames(spec, dir, ctx, log) {
  const framesDir = spec.out;
  freshDir(framesDir);
  const specFile = join(dir, 'spec.json');
  writeJson(specFile, spec);
  const args = blenderArgs({ script: BLENDER_SCRIPT, spec: specFile, save: ctx.config.save_blend ? join(dir, 'shot.blend') : null });
  await run(ctx.tools.blender, args, { timeoutMs: Math.max(600000, spec.frames * 120000), signal: ctx.signal });
  const made = countFiles(framesDir, '.png');
  if (made < spec.frames) throw new StudioToolError(`Blender wrote ${made} of ${spec.frames} frames`, { code: 'STUDIO_RENDER_INCOMPLETE' });
  log({ event: 'shot_rendered', frames: made });
}

async function smoothStage(framesDir, dir, frames, factor, ctx, log) {
  let input = framesDir;
  let count = frames;
  const passes = Math.log2(factor);
  for (let pass = 0; pass < passes; pass += 1) {
    const out = join(dir, `smooth${pass + 1}`);
    freshDir(out);
    count *= 2;
    await run(ctx.tools.rife, rifeArgs({ input, output: out, model: ctx.tools.rife_model, count, gpu: ctx.config.gpu_id }), { timeoutMs: Math.max(600000, count * 30000), signal: ctx.signal });
    const made = countFiles(out, '.png');
    if (made < count) throw new StudioToolError(`RIFE wrote ${made} of ${count} frames`, { code: 'STUDIO_SMOOTH_INCOMPLETE' });
    if (input !== framesDir && !ctx.config.keep_frames) rmSync(input, { recursive: true, force: true });
    input = out;
  }
  log({ event: 'shot_smoothed', frames: count });
  return input;
}

async function sharpenStage(input, dir, ctx, log) {
  const out = join(dir, 'sharp');
  freshDir(out);
  await run(ctx.tools.realesrgan, realesrganArgs({ input, output: out, models: ctx.tools.realesrgan_models, gpu: ctx.config.gpu_id }), { timeoutMs: 6 * 3600000, signal: ctx.signal });
  const want = countFiles(input, '.png');
  const made = countFiles(out, '.jpg');
  if (made < want) throw new StudioToolError(`Real-ESRGAN wrote ${made} of ${want} frames`, { code: 'STUDIO_SHARPEN_INCOMPLETE' });
  log({ event: 'shot_sharpened', frames: made });
  return out;
}

export async function renderShot(episode, shot, ctx, { epDir, log }) {
  const dir = join(epDir, 'shots', shot.id);
  mkdirSync(dir, { recursive: true });
  const timing = {};
  const shotLog = (e) => log({ shot: shot.id, ...e });
  let t = Date.now();

  const voices = await voiceStage(episode, shot, epDir, ctx, shotLog);
  timing.voices_s = seconds(t);
  const { plan, tracks, voiceEngines } = planStage(episode, shot, voices, epDir, dir);

  // Accent shots: one local AI still from ComfyUI, then animated as a still.
  let still = shot.still;
  if (shot.accent) {
    t = Date.now();
    const { accentStill } = await import('./accent.mjs');
    still = { image: await accentStill(shot.accent, { dir, url: ctx.config.comfy_url, log: shotLog, signal: ctx.signal }), depth: 0.35 };
    timing.accent_s = seconds(t);
  }

  const framesDir = join(dir, 'frames');
  const engine = ctx.config.engine === 'cycles' ? 'cycles' : 'eevee';
  const spec = shotSpec(episode, shot, plan, tracks, { out: framesDir, engine, samples: engine === 'cycles' ? ctx.config.cycles_samples : 8, still });
  const { factor, smooth, sharpen } = plannedMethods(episode, ctx);
  const audioKey = hash(readFileSync(join(dir, 'shot.wav')));
  const specKey = hash({ spec: { ...spec, out: null }, script: blenderScriptHash(), still: still ? hash(readFileSync(still.image)) : null });
  const finalKey = hash({ specKey, audioKey, smooth, sharpen, encoder: ctx.encoder, crf: ctx.config.crf, size: episode.final_size, fps: episode.fps });
  const stamp = readJson(join(dir, 'stamp.json'), {});
  const mp4 = join(dir, 'shot.mp4');
  if (stamp.final === finalKey && existsSync(mp4)) {
    shotLog({ event: 'shot_cached' });
    return { id: shot.id, cached: true, duration_s: plan.duration_s, ...stamp.methods, voice_engines: voiceEngines, timing: stamp.timing };
  }

  t = Date.now();
  if (!(stamp.render === specKey && countFiles(framesDir, '.png') >= spec.frames)) {
    shotLog({ event: 'shot_render_start', frames: spec.frames, engine });
    await renderShotFrames(spec, dir, ctx, shotLog);
    writeJson(join(dir, 'stamp.json'), { render: specKey });
  }
  timing.render_s = seconds(t);

  let current = framesDir;
  let inputFps = episode.render_fps;
  let usedSmooth = smooth;
  if (smooth === 'rife') {
    t = Date.now();
    try { current = await smoothStage(framesDir, dir, spec.frames, factor, ctx, shotLog); inputFps = episode.fps; }
    catch (error) { usedSmooth = ctx.config.fallback_smooth === 'blend' ? 'blend' : 'duplicate'; shotLog({ event: 'smooth_fallback', error: error.message, detail: error.detail, using: usedSmooth }); }
    timing.smooth_s = seconds(t);
  }

  let pattern = '%08d.png';
  let usedSharpen = sharpen;
  if (sharpen === 'realesrgan') {
    t = Date.now();
    try { current = await sharpenStage(current, dir, ctx, shotLog); pattern = '%08d.jpg'; }
    catch (error) { usedSharpen = 'lanczos'; shotLog({ event: 'sharpen_fallback', error: error.message, detail: error.detail }); }
    timing.sharpen_s = seconds(t);
  }

  t = Date.now();
  await run(ctx.tools.ffmpeg, encodeShotArgs({
    frames: current, pattern, inputFps, fps: episode.fps, audio: join(dir, 'shot.wav'), output: mp4,
    size: episode.final_size, encoder: ctx.encoder, crf: ctx.config.crf, smooth: usedSmooth === 'blend' ? 'blend' : 'none', seconds: plan.duration_s
  }), { timeoutMs: 3600000, signal: ctx.signal });
  timing.encode_s = seconds(t);

  if (!ctx.config.keep_frames) {
    for (const name of readdirSync(dir)) {
      if (/^(smooth\d|sharp)$/.test(name)) rmSync(join(dir, name), { recursive: true, force: true });
    }
  }
  const methods = { engine, smooth: usedSmooth, sharpen: usedSharpen, encoder: ctx.encoder };
  writeJson(join(dir, 'stamp.json'), { render: specKey, final: finalKey, methods, timing, frames: spec.frames, machine: hostname() });
  shotLog({ event: 'shot_done', ...methods, timing });
  return { id: shot.id, cached: false, duration_s: plan.duration_s, frames: spec.frames, ...methods, voice_engines: voiceEngines, timing };
}

// Join every shot of the episode (rendered here or copied in from another
// machine) into the final mp4 with captions.
export async function assembleEpisode(episode, ctx, { epDir, log = () => {}, music = null }) {
  const missing = episode.shots.filter((s) => !existsSync(join(epDir, 'shots', s.id, 'shot.mp4')) || !existsSync(join(epDir, 'shots', s.id, 'plan.json')));
  if (missing.length) {
    throw new StudioToolError(`shots not rendered yet: ${missing.map((s) => s.id).join(', ')}`, { code: 'STUDIO_SHOTS_MISSING' });
  }
  const outDir = join(epDir, 'out');
  mkdirSync(outDir, { recursive: true });
  let offset = 0;
  const plans = [];
  for (const shot of episode.shots) {
    const plan = readJson(join(epDir, 'shots', shot.id, 'plan.json'));
    plans.push({ offset_s: offset, plan });
    offset += plan.duration_s;
  }
  const cues = episodeCues(plans, episode.cast);
  const srt = join(outDir, `${episode.id}.srt`);
  writeFileSync(srt, toSrt(cues));
  writeFileSync(join(outDir, `${episode.id}.vtt`), toVtt(cues));
  writeFileSync(join(outDir, `${episode.id}.script.txt`), toScript(episode));
  const list = join(outDir, 'shots.txt');
  writeFileSync(list, concatList(episode.shots.map((s) => resolve(epDir, 'shots', s.id, 'shot.mp4'))));
  const video = join(outDir, `${episode.id}.mp4`);
  const t = Date.now();
  await run(ctx.tools.ffmpeg, assembleArgs({ list, output: video, srt: cues.length ? srt : null, music }), { timeoutMs: 3600000, signal: ctx.signal });
  log({ event: 'episode_assembled', video, duration_s: Math.round(offset * 1000) / 1000, wall_s: seconds(t) });
  return { video, srt, duration_s: Math.round(offset * 1000) / 1000, cues: cues.length };
}

// The whole run. raw may be an episode object or one already normalized.
export async function renderEpisode(raw, options = {}) {
  const episode = normalizeEpisode(raw);
  const baseDir = options.episodeDir;
  const assetRoot = options.assetRoot;
  for (const shot of episode.shots) {
    if (shot.still) shot.still.image = resolveAsset(shot.still.image, { baseDir, assetRoot });
    if (shot.accent) shot.accent.workflow = resolveAsset(shot.accent.workflow, { baseDir, assetRoot });
  }
  const music = episode.music ? resolveAsset(episode.music, { baseDir, assetRoot }) : null;
  const ctx = options.ctx || await prepareContext(options);
  ctx.signal = options.signal;
  const workDir = resolve(options.workDir || ctx.config.work_dir || join(process.cwd(), 'studio-work'));
  const epDir = join(workDir, episode.id);
  mkdirSync(epDir, { recursive: true });
  writeJson(join(epDir, 'episode.json'), episode);
  const log = options.log || makeLogger(join(epDir, 'log.jsonl'), options.sink);
  const selected = options.shots?.length ? selectShots(episode, options.shots) : episode.shots;
  const started = Date.now();
  log({ event: 'episode_start', episode: episode.id, shots: selected.length, encoder: ctx.encoder, role: ctx.config.role, machine: hostname() });

  const results = [];
  for (const shot of selected) {
    results.push(await renderShot(episode, shot, ctx, { epDir, log }));
  }
  const complete = episode.shots.every((s) => existsSync(join(epDir, 'shots', s.id, 'shot.mp4')));
  let output = null;
  if (options.assemble !== false && complete) output = await assembleEpisode(episode, ctx, { epDir, log, music });
  const manifest = {
    schema: 'mccluster-studio-run/1',
    episode: { id: episode.id, title: episode.title, fps: episode.fps, size: episode.final_size },
    machine: { name: hostname(), role: ctx.config.role, config: ctx.config.source },
    finished_at: new Date().toISOString(),
    wall_s: seconds(started),
    shots: results,
    complete,
    output
  };
  writeJson(join(epDir, complete ? 'out' : '.', complete ? 'manifest.json' : `run-${Date.now()}.json`), manifest);
  log({ event: 'episode_done', complete, wall_s: manifest.wall_s, video: output?.video || null });
  return manifest;
}

// Copy rendered shot folders from another machine's work folder into this
// one (for example after scp from the OVH server), keeping newer copies.
export function importShots(fromEpDir, toEpDir, ids = null) {
  const shotsDir = join(fromEpDir, 'shots');
  const copied = [];
  for (const id of readdirSync(shotsDir)) {
    if (ids && !ids.includes(id)) continue;
    const src = join(shotsDir, id);
    if (!existsSync(join(src, 'shot.mp4')) || !existsSync(join(src, 'plan.json'))) continue;
    const dst = join(toEpDir, 'shots', id);
    mkdirSync(dst, { recursive: true });
    for (const name of ['shot.mp4', 'plan.json', 'stamp.json', 'shot.wav']) {
      if (existsSync(join(src, name))) copyFileSync(join(src, name), join(dst, name));
    }
    copied.push(id);
  }
  return copied;
}
