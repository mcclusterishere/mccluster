#!/usr/bin/env node
// McCluster Studio command line. Run from core/:  npm run studio -- <command>
//
//   doctor                         what this machine has, and what's missing
//   plan <episode.json>            check an episode and show its timing
//   render <episode.json>          make the episode (or --shots sh01,sh02)
//   assemble <episode.json>        join rendered shots (--import <work dir> first)
//   write "<premise>"              draft an episode with the local model
//   check <episode.json>           let the local vision model look at shots
//   queue add|list|run             overnight queue
//   bench                          time one short shot on this machine
//   demo                           render the bundled two-character demo

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeEpisode, planShot, selectShots } from './episode.mjs';
import { checkShot, writeEpisode } from './local-ai.mjs';
import { assembleEpisode, importShots, makeLogger, plannedMethods, prepareContext, renderEpisode, resolveAsset } from './pipeline.mjs';
import { addJob, listJobs, runQueue, untilTime } from './queue.mjs';
import { grabFrameArgs, loadConfig, resolveTools, run } from './tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEMO_EPISODE = join(HERE, '..', '..', 'studio', 'examples', 'demo-episode.json');

export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) out[k] = v;
      else if (argv[i + 1] != null && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

function readEpisodeFile(file) {
  if (!file) throw new Error('give an episode file, like core/studio/examples/demo-episode.json');
  const path = resolve(file);
  return { path, raw: JSON.parse(readFileSync(path, 'utf8')) };
}

const say = (s) => process.stdout.write(`${s}\n`);
const shotList = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : null);
const quietSink = () => {};
const humanSink = (e) => {
  const tag = e.shot ? `[${e.shot}] ` : '';
  const keep = ['episode_start', 'shot_render_start', 'shot_rendered', 'shot_smoothed', 'shot_sharpened', 'shot_done', 'shot_cached',
    'smooth_fallback', 'sharpen_fallback', 'tts_engine_failed', 'tts_skip', 'episode_assembled', 'episode_done', 'queue_job_start', 'queue_job_done', 'queue_job_failed'];
  if (keep.includes(e.event)) {
    const extra = Object.entries(e).filter(([k]) => !['at', 'event', 'shot'].includes(k)).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ');
    say(`${tag}${e.event.replace(/_/g, ' ')} ${extra}`.trim());
  }
};

async function doctor(opts) {
  const config = loadConfig({ path: opts.config });
  const tools = resolveTools(config);
  say(`config: ${config.source || 'none found (using defaults and PATH)'}`);
  say(`role: ${config.role}   engine: ${config.engine}   work: ${config.work_dir || '(current folder)/studio-work'}`);
  const rows = [
    ['blender', 'renders shots', true], ['ffmpeg', 'encodes and joins video', true], ['ffprobe', 'reads media lengths', false],
    ['rife', 'smooths 12 fps to 24 fps (GPU)', false], ['rife_model', 'RIFE model folder', false],
    ['realesrgan', 'sharpens 720p to 1080p (GPU)', false], ['kokoro_model', 'Kokoro voice model', false],
    ['kokoro_voices', 'Kokoro voices file', false], ['kokoro_python', 'python that runs Kokoro', false]
  ];
  let missingRequired = 0;
  for (const [key, what, required] of rows) {
    if (!tools[key] && required) missingRequired += 1;
    say(`${tools[key] ? 'ok     ' : required ? 'MISSING' : 'absent '} ${key.padEnd(14)} ${what}${tools[key] ? `  (${tools[key]})` : ''}`);
  }
  const ctx = await prepareContext({ config, tools, allowMissing: true });
  const methods = plannedMethods({ fps: 24, render_fps: 12 }, ctx);
  say(`encoder: ${ctx.encoder}   smoothing: ${methods.smooth}   sharpening: ${methods.sharpen}   voices: ${config.tts.join(' > ')}`);
  for (const [name, url, path] of [['local AI', config.adapter_url, '/health'], ['ComfyUI', config.comfy_url, '/system_stats']]) {
    try {
      const r = await fetch(`${url}${path}`, { signal: AbortSignal.timeout(3000) });
      say(`${r.ok ? 'ok     ' : 'absent '} ${name} at ${url}`);
    } catch { say(`absent  ${name} at ${url}`); }
  }
  return missingRequired ? 2 : 0;
}

function planCmd(opts) {
  const { raw } = readEpisodeFile(opts._[1]);
  const episode = normalizeEpisode(raw);
  let total = 0;
  for (const shot of selectShots(episode, shotList(opts.shots) || [])) {
    const plan = planShot(shot, episode);
    total += plan.duration_s;
    say(`${shot.id.padEnd(8)} ${shot.camera.kind.padEnd(7)} ${shot.move.padEnd(9)} ${plan.duration_s.toFixed(1).padStart(5)}s  ${plan.render_frames} frames  ${shot.lines.length} line(s)`);
  }
  say(`${episode.title}: ${episode.shots.length} shots, about ${total.toFixed(1)}s (estimated before voices are made)`);
  return 0;
}

async function renderCmd(opts, file) {
  const { path, raw } = readEpisodeFile(file);
  const manifest = await renderEpisode(raw, {
    episodeDir: dirname(path), workDir: opts.work, shots: shotList(opts.shots), configPath: opts.config,
    assemble: !opts['no-assemble'], sink: opts.json ? undefined : humanSink
  });
  say(manifest.output ? `done: ${manifest.output.video} (${manifest.output.duration_s}s)` : `rendered ${manifest.shots.length} shot(s); the episode is not complete yet, so nothing was joined`);
  return 0;
}

async function assembleCmd(opts) {
  const { path, raw } = readEpisodeFile(opts._[1]);
  const episode = normalizeEpisode(raw);
  const ctx = await prepareContext({ configPath: opts.config });
  const workDir = resolve(opts.work || ctx.config.work_dir || 'studio-work');
  const epDir = join(workDir, episode.id);
  if (opts.import) say(`imported shots: ${importShots(join(resolve(opts.import), episode.id), epDir).join(', ') || 'none'}`);
  const music = episode.music ? resolveAsset(episode.music, { baseDir: dirname(path) }) : null;
  const out = await assembleEpisode(episode, ctx, { epDir, log: makeLogger(join(epDir, 'log.jsonl'), humanSink), music });
  say(`done: ${out.video} (${out.duration_s}s, ${out.cues} captions)`);
  return 0;
}

async function writeCmd(opts) {
  const premise = opts._.slice(1).join(' ').trim();
  if (!premise) throw new Error('give a premise in quotes, like: write "two neighbours argue over a parcel"');
  const config = loadConfig({ path: opts.config });
  const { episode, model, attempts } = await writeEpisode(premise, {
    url: config.adapter_url, implementation: opts.model || config.chat_implementation,
    minutes: Number(opts.minutes || 1), castSize: Number(opts.cast || 2)
  });
  const out = resolve(opts.out || `${episode.id}.json`);
  writeFileSync(out, JSON.stringify(episode, null, 2) + '\n');
  say(`wrote ${out} with ${model} (${episode.shots.length} shots, ${attempts} attempt(s)). Read it over, then: studio render ${out}`);
  return 0;
}

async function checkCmd(opts) {
  const { raw } = readEpisodeFile(opts._[1]);
  const episode = normalizeEpisode(raw);
  const config = loadConfig({ path: opts.config });
  const tools = resolveTools(config);
  const epDir = join(resolve(opts.work || config.work_dir || 'studio-work'), episode.id);
  const names = new Map(episode.cast.map((c) => [c.id, c.name]));
  const report = [];
  for (const shot of selectShots(episode, shotList(opts.shots) || [])) {
    const dir = join(epDir, 'shots', shot.id);
    const mp4 = join(dir, 'shot.mp4');
    if (!existsSync(mp4)) { report.push({ shot_id: shot.id, ok: false, issues: ['not rendered yet'] }); continue; }
    const plan = JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8'));
    const frames = [];
    for (const [i, at] of [0.1, 0.5, 0.9].map((p, i) => [i, Math.max(0, plan.duration_s * p)])) {
      const jpg = join(dir, `check-${i}.jpg`);
      await run(tools.ffmpeg, grabFrameArgs({ input: mp4, at: at.toFixed(2), output: jpg }), { timeoutMs: 60000 });
      frames.push(jpg);
    }
    const result = await checkShot(shot, frames, { url: config.adapter_url, implementation: config.vision_implementation, castNames: names });
    report.push(result);
    say(`${shot.id}: ${result.ok ? 'looks fine' : result.issues.join('; ')}`);
  }
  writeFileSync(join(epDir, 'check.json'), JSON.stringify({ checked_at: new Date().toISOString(), shots: report }, null, 2) + '\n');
  return report.every((r) => r.ok) ? 0 : 1;
}

async function queueCmd(opts) {
  const config = loadConfig({ path: opts.config });
  const root = resolve(opts.queue || config.queue_dir || join(config.work_dir || 'studio-work', 'queue'));
  const sub = opts._[1];
  if (sub === 'add') {
    const job = addJob(root, { episode: opts._[2], shots: shotList(opts.shots), note: opts.note || '' });
    say(`queued ${job.id}: ${job.episode}`);
    return 0;
  }
  if (sub === 'list') {
    const jobs = listJobs(root);
    for (const [state, list] of Object.entries(jobs)) say(`${state}: ${list.length}${list.length ? `  ${list.map((j) => j.id).join(', ')}` : ''}`);
    return 0;
  }
  if (sub === 'run') {
    const until = untilTime(opts.until);
    const log = makeLogger(join(root, 'queue.log.jsonl'), humanSink);
    const result = await runQueue(root, async (job) => {
      const raw = JSON.parse(readFileSync(job.episode, 'utf8'));
      return renderEpisode(raw, { episodeDir: dirname(job.episode), workDir: opts.work, shots: job.shots, configPath: opts.config, sink: humanSink });
    }, { until, max: opts.max ? Number(opts.max) : Infinity, log });
    say(result.busy ? 'another queue runner is already working' : `finished ${result.ran} job(s)`);
    return 0;
  }
  throw new Error('queue needs add <episode.json>, list or run');
}

// One short shot from the demo, timed stage by stage, and a per-minute
// estimate for this machine. Saved next to studio.json as measured-studio.json.
async function benchCmd(opts) {
  const config = loadConfig({ path: opts.config });
  const demo = JSON.parse(readFileSync(DEMO_EPISODE, 'utf8'));
  const secondsWanted = Number(opts.seconds || 4);
  demo.id = 'bench';
  demo.shots = [{ id: 'bench', camera: 'medium', move: 'push_in', duration_s: secondsWanted, lines: [demo.shots[0].lines[0]] }];
  const workDir = join(tmpdir(), `mccluster-studio-bench-${Date.now()}`);
  const manifest = await renderEpisode(demo, { workDir, config, sink: opts.json ? undefined : quietSink });
  const shot = manifest.shots[0];
  const finished = manifest.output.duration_s;
  const per = (s) => (s == null ? null : Math.round((s / finished) * 60));
  const result = {
    measured_at: new Date().toISOString(), role: config.role, engine: shot.engine, smooth: shot.smooth, sharpen: shot.sharpen, encoder: shot.encoder,
    frames: shot.frames, finished_seconds: finished, stage_seconds: shot.timing,
    seconds_per_finished_minute: Object.fromEntries(Object.entries(shot.timing).map(([k, v]) => [k.replace(/_s$/, ''), per(v)]))
  };
  result.seconds_per_finished_minute.total = Object.values(result.seconds_per_finished_minute).reduce((a, b) => a + (b || 0), 0);
  const target = config.source ? join(dirname(config.source), 'measured-studio.json') : join(workDir, 'measured-studio.json');
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(result, null, 2) + '\n');
  say(`one finished minute takes about ${Math.round(result.seconds_per_finished_minute.total / 60)} min here (${shot.engine}, ${shot.smooth}, ${shot.sharpen}, ${shot.encoder})`);
  for (const [k, v] of Object.entries(result.seconds_per_finished_minute)) say(`  ${k.padEnd(8)} ${v}s per finished minute`);
  say(`saved ${target}`);
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const cmd = opts._[0];
  switch (cmd) {
    case 'doctor': return doctor(opts);
    case 'plan': return planCmd(opts);
    case 'render': return renderCmd(opts, opts._[1]);
    case 'demo': return renderCmd(opts, DEMO_EPISODE);
    case 'assemble': return assembleCmd(opts);
    case 'write': return writeCmd(opts);
    case 'check': return checkCmd(opts);
    case 'queue': return queueCmd(opts);
    case 'bench': return benchCmd(opts);
    default:
      say('McCluster Studio: doctor | plan | render | demo | assemble | write | check | queue add|list|run | bench');
      return cmd ? 1 : 0;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }).catch((error) => {
    process.stderr.write(`studio: ${error.message}${error.detail ? `\n${error.detail}` : ''}\n`);
    process.exitCode = 1;
  });
}
