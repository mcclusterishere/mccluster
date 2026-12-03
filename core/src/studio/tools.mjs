// Where the studio's programs live on this machine, and how to call them.
// Nothing here installs anything: the setup scripts do that, with the owner's
// yes, and write studio.json. This module only finds what is already there.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

const IS_WIN = platform() === 'win32';

export class StudioToolError extends Error {
  constructor(message, { tool, code = 'STUDIO_TOOL_FAILED', detail } = {}) {
    super(message);
    this.name = 'StudioToolError';
    this.code = code;
    this.tool = tool;
    this.detail = detail;
  }
}

// studio.json is looked up in this order. The setup scripts write the second
// (Windows) or third (Linux, macOS) location.
export function configCandidates(env = process.env) {
  const list = [];
  if (env.MCCLUSTER_STUDIO_CONFIG) list.push(resolve(env.MCCLUSTER_STUDIO_CONFIG));
  if (IS_WIN) list.push(join(env.ProgramData || 'C:\\ProgramData', 'mccluster-node', 'studio', 'studio.json'));
  list.push(join(env.HOME || homedir(), '.mccluster-studio', 'studio.json'));
  return list;
}

export const CONFIG_DEFAULTS = Object.freeze({
  role: 'any',
  engine: 'eevee',
  cycles_samples: 16,
  encoder: 'auto',
  crf: 18,
  gpu_id: 0,
  tts: ['kokoro', 'system', 'silent'],
  smooth: 'rife',
  sharpen: 'realesrgan',
  fallback_smooth: 'duplicate',
  keep_frames: false,
  adapter_url: 'http://127.0.0.1:4790',
  chat_implementation: 'qwen3.8b.local',
  vision_implementation: 'qwen3-vl.8b.local',
  comfy_url: 'http://127.0.0.1:8188',
  tools: {}
});

export function loadConfig({ env = process.env, path } = {}) {
  const candidates = path ? [resolve(path)] : configCandidates(env);
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    let raw;
    try { raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
    catch (error) { throw new StudioToolError(`studio config ${file} is not valid JSON: ${error.message}`, { code: 'STUDIO_CONFIG_INVALID' }); }
    return { ...CONFIG_DEFAULTS, ...raw, tools: { ...(raw.tools || {}) }, source: file };
  }
  return { ...CONFIG_DEFAULTS, tools: {}, source: null };
}

// Look for a program on PATH, the way a shell would.
export function which(name, env = process.env) {
  const exts = IS_WIN ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';').map((e) => e.toLowerCase()) : [''];
  for (const dir of String(env.PATH || env.Path || '').split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const candidate = join(dir, name.toLowerCase().endsWith(ext) ? name : name + ext);
      try { if (statSync(candidate).isFile()) return candidate; } catch { /* keep looking */ }
    }
  }
  return null;
}

const PATH_NAMES = {
  blender: 'blender',
  ffmpeg: 'ffmpeg',
  ffprobe: 'ffprobe',
  python: IS_WIN ? 'python' : 'python3',
  rife: 'rife-ncnn-vulkan',
  realesrgan: 'realesrgan-ncnn-vulkan',
  espeak: 'espeak-ng',
  say: 'say',
  powershell: IS_WIN ? 'powershell' : 'pwsh'
};

// Resolve every tool once. Configured paths win; PATH is the fallback.
// Model folders and files are only ever taken from the config.
export function resolveTools(config, env = process.env) {
  const out = {};
  for (const [key, name] of Object.entries(PATH_NAMES)) {
    const configured = config.tools?.[key];
    if (configured && existsSync(configured)) out[key] = configured;
    else if (!configured) out[key] = which(name, env);
    else out[key] = null;
  }
  for (const key of ['rife_model', 'realesrgan_models', 'kokoro_model', 'kokoro_voices', 'kokoro_python']) {
    const value = config.tools?.[key];
    out[key] = value && existsSync(value) ? value : null;
  }
  // The Kokoro venv's python is preferred for TTS; plain python otherwise.
  if (!out.kokoro_python && out.python) out.kokoro_python = out.python;
  return out;
}

// Run a program without a shell. Arguments never pass through cmd.exe or sh,
// so text from a script cannot turn into a command.
export function run(command, args, { cwd, env, timeoutMs = 0, signal, input, onLine } = {}) {
  return new Promise((resolvePromise, reject) => {
    if (!command) { reject(new StudioToolError('program not found', { code: 'STUDIO_TOOL_MISSING' })); return; }
    const child = spawn(command, args, { cwd, env: env ? { ...process.env, ...env } : process.env, windowsHide: true, signal });
    let stdout = '';
    let stderr = '';
    let timer = null;
    let partial = '';
    if (timeoutMs > 0) timer = setTimeout(() => { child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', (d) => {
      const s = d.toString();
      stdout = (stdout + s).slice(-200000);
      if (onLine) {
        partial += s;
        const lines = partial.split(/\r?\n/);
        partial = lines.pop();
        for (const line of lines) if (line.trim()) onLine(line);
      }
    });
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-200000); });
    child.on('error', (error) => { if (timer) clearTimeout(timer); reject(new StudioToolError(`${command}: ${error.message}`, { tool: command, code: error.code === 'ENOENT' ? 'STUDIO_TOOL_MISSING' : 'STUDIO_TOOL_FAILED' })); });
    child.on('close', (code, sig) => {
      if (timer) clearTimeout(timer);
      if (code === 0) { resolvePromise({ code, stdout, stderr }); return; }
      const tail = (stderr || stdout).trim().split(/\r?\n/).slice(-12).join('\n');
      reject(new StudioToolError(`${command.split(/[\\/]/).pop()} exited ${code ?? sig}`, { tool: command, detail: tail }));
    });
    if (input != null) child.stdin.end(input);
    else child.stdin.end();
  });
}

// ---- Command builders (pure; tested without the programs installed) ----

const QUIET = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];

export function normalizeVoiceArgs(input, output) {
  return [...QUIET, '-i', input, '-ac', '1', '-ar', '48000', '-sample_fmt', 's16', '-af', 'loudnorm=I=-18:TP=-2:LRA=11', output];
}

export function blenderArgs({ script, spec, save }) {
  const args = ['-b', '--factory-startup', '-noaudio', '--python-exit-code', '1', '-P', script, '--', '--spec', spec];
  if (save) args.push('--save', save);
  return args;
}

// rife-ncnn-vulkan doubles the frame count; frames come out as %08d.png.
export function rifeArgs({ input, output, model, count, gpu = 0, threads = '1:2:2' }) {
  return ['-i', input, '-o', output, '-m', model, '-n', String(count), '-g', String(gpu), '-j', threads, '-f', '%08d.png'];
}

// realesr-animevideov3 at 2x is the light video model: 720p in, 1440p out.
export function realesrganArgs({ input, output, models, gpu = 0, format = 'jpg' }) {
  const args = ['-i', input, '-o', output, '-n', 'realesr-animevideov3', '-s', '2', '-g', String(gpu), '-f', format];
  if (models) args.push('-m', models);
  return args;
}

export function encoderArgs(encoder, crf = 18) {
  if (encoder === 'h264_amf') return ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf + 2)];
  if (encoder === 'h264_videotoolbox') return ['-c:v', 'h264_videotoolbox', '-b:v', '12M'];
  return ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-tune', 'animation'];
}

// One shot: frames + its soundtrack -> an mp4 at the final size and rate.
// inputFps is the rate of the frames on disk. When frames were not smoothed,
// `smooth` says how ffmpeg should fill the gaps (duplicate or blend).
export function encodeShotArgs({ frames, pattern = '%08d.png', inputFps, fps, audio, output, size, encoder = 'libx264', crf = 18, smooth = 'none', seconds }) {
  const filters = [];
  if (inputFps !== fps) {
    if (smooth === 'blend') filters.push(`minterpolate=fps=${fps}:mi_mode=blend`);
    else filters.push(`fps=${fps}`);
  }
  filters.push(`scale=${size[0]}:${size[1]}:flags=lanczos`, 'format=yuv420p');
  const args = [...QUIET, '-framerate', String(inputFps), '-i', join(frames, pattern)];
  if (audio) args.push('-i', audio);
  args.push('-vf', filters.join(','), '-r', String(fps), ...encoderArgs(encoder, crf));
  if (audio) args.push('-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
  if (seconds) args.push('-t', String(seconds));
  args.push('-movflags', '+faststart', output);
  return args;
}

// Concat shot files (all made by encodeShotArgs, so streams match) and add
// soft captions and an optional music bed that ducks under the voices.
export function assembleArgs({ list, output, srt, music, musicVolume = 0.22 }) {
  const args = [...QUIET, '-f', 'concat', '-safe', '0', '-i', list];
  let next = 1;
  let srtIndex = null;
  let musicIndex = null;
  if (music) { args.push('-stream_loop', '-1', '-i', music); musicIndex = next++; }
  if (srt) { args.push('-i', srt); srtIndex = next++; }
  if (musicIndex != null) {
    args.push('-filter_complex',
      `[${musicIndex}:a]volume=${musicVolume},aresample=48000[bed];` +
      '[0:a]asplit=2[voice][key];' +
      '[bed][key]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=400[ducked];' +
      '[voice][ducked]amix=inputs=2:duration=first:normalize=0[mix]',
      '-map', '0:v:0', '-map', '[mix]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'copy');
  }
  if (srtIndex != null) args.push('-map', `${srtIndex}:s:0`, '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng');
  args.push('-movflags', '+faststart', output);
  return args;
}

export function concatList(files) {
  // ffmpeg's concat demuxer wants forward slashes and escaped quotes.
  return files.map((f) => `file '${f.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n';
}

export function grabFrameArgs({ input, at, output, width = 640 }) {
  return [...QUIET, '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', '4', output];
}

// ---- Probes ----

export async function ffmpegHasEncoder(ffmpeg, encoder) {
  try {
    const { stdout } = await run(ffmpeg, ['-hide_banner', '-encoders'], { timeoutMs: 15000 });
    return new RegExp(`\\s${encoder}\\s`).test(stdout);
  } catch { return false; }
}

// Listed is not the same as working (an AMD encoder needs AMD drivers), so
// try a one-second test clip before trusting a hardware encoder.
export async function pickEncoder(ffmpeg, wanted = 'auto') {
  const order = wanted === 'auto'
    ? (IS_WIN ? ['h264_amf', 'libx264'] : platform() === 'darwin' ? ['h264_videotoolbox', 'libx264'] : ['libx264'])
    : [wanted, 'libx264'];
  for (const encoder of order) {
    if (encoder === 'libx264') return 'libx264';
    if (!(await ffmpegHasEncoder(ffmpeg, encoder))) continue;
    try {
      await run(ffmpeg, [...QUIET, '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:d=1', ...encoderArgs(encoder), '-f', 'null', '-'], { timeoutMs: 30000 });
      return encoder;
    } catch { /* fall through to the next encoder */ }
  }
  return 'libx264';
}

export async function mediaSeconds(ffprobe, file) {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { timeoutMs: 30000 });
  const n = Number(stdout.trim());
  return Number.isFinite(n) ? n : null;
}
