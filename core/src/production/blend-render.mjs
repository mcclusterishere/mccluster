/* ============================================================
   COMMITTED .BLEND RENDER — the worker half of mccluster-blend-render/1.

   Renders stills of a .blend that is committed to a Git repository the
   machine owner configured, at the exact commit the job names, on this
   node's GPU (Blender Cycles). Called by the production executor
   (executor.mjs) for capability production.blend.cycles.

     source     the commit is fetched into the owner's clone; the .blend
                and the files beside it are written out of Git, blob by
                blob, into jobs/<job id>/src/ (never a checkout of the
                owner's working tree, never a shell);
     approval   the .blend must sit under one of the repository's
                allowed_prefixes; a recipe must be one the owner pinned,
                and the script at that commit must be exactly the pinned
                Git blob (its content), with options of the pinned types;
     GPU        tools/production/blender/gpu_guard.py runs before any
                render script: it enables the owner's compute device type,
                refuses to continue without a matching GPU, and forces
                every Cycles render onto the GPU at render time (a script
                that sets the CPU is overridden), recording each render;
     output     a fresh folder every run:
                renders/blend/<render_id>/<commit12>-<job8>-<UTC stamp>/,
                stills with sha256, the guard's receipt, the worker log.

   The job carries ids, a commit, a repo-relative path and typed options.
   Nothing here runs a caller-supplied command, script or argument list.
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BLENDER_NAME, BLEND_RENDER_BOUNDS, GIT_BLOB, RECIPE_ID, REPO_ID, RESERVED_RECIPE_OPTIONS, isRelativeProjectPath } from './contract.mjs';

export const BLEND_RENDER_ADAPTER = 'mccluster-blend-render/1';
export const GPU_GUARD_SCHEMA = 'mccluster-blender-gpu-guard/1';
export const CAMERAS_RESULT_SCHEMA = 'mccluster-blend-cameras-result/1';
// Cycles compute device types Blender's preferences accept.
export const COMPUTE_DEVICE_TYPES = Object.freeze(['HIP', 'CUDA', 'OPTIX', 'ONEAPI', 'METAL']);
const IMAGE_EXT = /\.(png|jpe?g|exr|tiff?)$/i;
// Artifacts reported per job; a larger set is still on disk and reported
// as one folder artifact with the count.
export const MAX_STILL_ARTIFACTS = 150;

export class BlendRenderError extends Error {
  constructor(message, { code = 'BLEND_RENDER_FAILED', status = 500, retryable = false, detail = null } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.detail = detail;
  }
}

/* ---------- owner config ---------- */

function relPrefix(value) {
  const text = String(value || '').replace(/\/+$/, '');
  return isRelativeProjectPath(text) ? text : null;
}

// blend_repositories, blender_recipes and blender_gpu from the executor
// config. Anything malformed is a config error at start, not at job time.
export function loadBlendConfig(raw = {}) {
  const repositories = {};
  for (const [id, entry] of Object.entries(raw.blend_repositories || {})) {
    if (!REPO_ID.test(id)) throw new BlendRenderError(`blend repository id ${id} is invalid`, { code: 'CONFIG_INVALID' });
    if (!entry || typeof entry.git_dir !== 'string' || !path.isAbsolute(entry.git_dir)) throw new BlendRenderError(`blend repository ${id} needs an absolute git_dir`, { code: 'CONFIG_INVALID' });
    const prefixes = (entry.allowed_prefixes || []).map(relPrefix);
    if (!prefixes.length || prefixes.some((p) => !p)) throw new BlendRenderError(`blend repository ${id} needs allowed_prefixes (repo-relative folders)`, { code: 'CONFIG_INVALID' });
    const remote = String(entry.remote || 'origin');
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(remote)) throw new BlendRenderError(`blend repository ${id} remote must be a remote name`, { code: 'CONFIG_INVALID' });
    repositories[id] = {
      id,
      gitDir: path.resolve(entry.git_dir),
      remote,
      allowedPrefixes: prefixes,
      maxFiles: Math.max(1, Math.min(20_000, Number(entry.max_files) || 4000)),
      maxBytes: Math.max(1 << 20, Math.min(16 * 1024 ** 3, Number(entry.max_bytes) || 2 * 1024 ** 3))
    };
  }
  const recipes = {};
  for (const [id, entry] of Object.entries(raw.blender_recipes || {})) {
    if (!RECIPE_ID.test(id)) throw new BlendRenderError(`recipe id ${id} is invalid`, { code: 'CONFIG_INVALID' });
    if (!entry || !repositories[entry.repository]) throw new BlendRenderError(`recipe ${id} names no configured blend repository`, { code: 'CONFIG_INVALID' });
    if (!isRelativeProjectPath(entry.script) || !/\.py$/.test(entry.script)) throw new BlendRenderError(`recipe ${id} script must be a repo-relative .py path`, { code: 'CONFIG_INVALID' });
    if (!GIT_BLOB.test(String(entry.script_blob || ''))) throw new BlendRenderError(`recipe ${id} must pin script_blob (git rev-parse <commit>:<script>)`, { code: 'CONFIG_INVALID' });
    const options = {};
    for (const [name, spec] of Object.entries(entry.options || {})) {
      if (!/^[a-z][a-z0-9_]{0,31}$/.test(name) || RESERVED_RECIPE_OPTIONS.includes(name)) throw new BlendRenderError(`recipe ${id} option ${name} is not allowed`, { code: 'CONFIG_INVALID' });
      if (!['int', 'list', 'resolution', 'enum'].includes(spec?.type)) throw new BlendRenderError(`recipe ${id} option ${name} type must be int, list, resolution or enum`, { code: 'CONFIG_INVALID' });
      options[name] = {
        type: spec.type,
        min: Number.isInteger(spec.min) ? spec.min : 1,
        max: Number.isInteger(spec.max) ? spec.max : 4096,
        maxItems: Math.max(1, Math.min(BLEND_RENDER_BOUNDS.maxListItems, Number(spec.max_items) || BLEND_RENDER_BOUNDS.maxListItems)),
        values: Array.isArray(spec.values) ? spec.values.filter((v) => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(v)) : [],
        maxEdge: Math.max(64, Math.min(7680, Number(spec.max_edge) || 7680))
      };
    }
    const outdirArg = String(entry.outdir_arg || 'outdir');
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(outdirArg)) throw new BlendRenderError(`recipe ${id} outdir_arg is invalid`, { code: 'CONFIG_INVALID' });
    const expect = entry.expect && typeof entry.expect === 'object' ? entry.expect : null;
    if (expect && (!options[expect.per_item_of] || options[expect.per_item_of].type !== 'list' || !/^[A-Za-z0-9_.{}-]{3,80}$/.test(String(expect.file || '')) || !String(expect.file).includes('{item}'))) {
      throw new BlendRenderError(`recipe ${id} expect must name a list option and a file pattern with {item}`, { code: 'CONFIG_INVALID' });
    }
    recipes[id] = {
      id,
      repository: entry.repository,
      script: entry.script,
      scriptBlob: entry.script_blob,
      blends: Array.isArray(entry.blends) ? entry.blends.filter(isRelativeProjectPath) : [],
      options,
      outdirArg,
      expect: expect ? { perItemOf: expect.per_item_of, file: String(expect.file) } : null,
      minStills: Math.max(1, Number(entry.min_stills) || 1)
    };
  }
  const gpuRaw = raw.blender_gpu || {};
  const deviceType = gpuRaw.compute_device_type == null ? null : String(gpuRaw.compute_device_type).toUpperCase();
  if (deviceType != null && !COMPUTE_DEVICE_TYPES.includes(deviceType)) throw new BlendRenderError(`blender_gpu.compute_device_type must be one of ${COMPUTE_DEVICE_TYPES.join(', ')}`, { code: 'CONFIG_INVALID' });
  const requireDevice = typeof gpuRaw.require_device === 'string' && /^[A-Za-z0-9 ()._-]{2,80}$/.test(gpuRaw.require_device) ? gpuRaw.require_device : null;
  return { repositories, recipes, gpu: { computeDeviceType: deviceType, requireDevice } };
}

// A recipe's options from the job, checked against the owner's pin and
// turned into the script's argument pairs. Unknown options are refused.
export function recipeArgs(recipe, options = {}, outdir) {
  const args = [`--${recipe.outdirArg}`, outdir];
  const values = {};
  for (const [name, value] of Object.entries(options)) {
    const spec = recipe.options[name];
    if (!spec) throw new BlendRenderError(`recipe ${recipe.id} has no option ${name}`, { code: 'RECIPE_OPTION_REFUSED', status: 422 });
    let text;
    if (spec.type === 'int') {
      if (!Number.isInteger(value) || value < spec.min || value > spec.max) throw new BlendRenderError(`recipe option ${name} must be an integer ${spec.min}..${spec.max}`, { code: 'RECIPE_OPTION_REFUSED', status: 422 });
      text = String(value);
    } else if (spec.type === 'list') {
      const list = Array.isArray(value) ? value : String(value).split(',');
      if (!list.length || list.length > spec.maxItems || !list.every((v) => BLENDER_NAME.test(v))) throw new BlendRenderError(`recipe option ${name} must be 1..${spec.maxItems} plain names`, { code: 'RECIPE_OPTION_REFUSED', status: 422 });
      values[name] = list;
      text = list.join(',');
    } else if (spec.type === 'resolution') {
      const m = /^(\d{2,4})x(\d{2,4})$/.exec(String(value));
      if (!m || +m[1] < 64 || +m[2] < 64 || +m[1] > spec.maxEdge || +m[2] > spec.maxEdge) throw new BlendRenderError(`recipe option ${name} must be WIDTHxHEIGHT, 64..${spec.maxEdge}`, { code: 'RECIPE_OPTION_REFUSED', status: 422 });
      text = `${+m[1]}x${+m[2]}`;
    } else {
      if (!spec.values.includes(String(value))) throw new BlendRenderError(`recipe option ${name} must be one of ${spec.values.join(', ')}`, { code: 'RECIPE_OPTION_REFUSED', status: 422 });
      text = String(value);
    }
    args.push(`--${name}`, text);
  }
  return { args, lists: values };
}

/* ---------- git, without a shell ---------- */

// Runs git with a fixed argument list. stdout is collected as a Buffer
// (bounded) or streamed to a file; never parsed by a shell.
export function gitRunner(gitBinary = 'git') {
  function run(args, { cwd, toFile = null, maxBytes = 64 * 1024 * 1024, timeoutMs = 600_000, signal } = {}) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new BlendRenderError('canceled', { code: 'CANCELED' }));
      const child = spawn(gitBinary, args, { cwd, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never' } });
      const chunks = [];
      let size = 0;
      let stderr = '';
      let sink = null;
      if (toFile) {
        sink = fs.createWriteStream(toFile);
        child.stdout.pipe(sink);
      } else {
        child.stdout.on('data', (c) => { size += c.length; if (size <= maxBytes) chunks.push(c); });
      }
      child.stderr.on('data', (c) => { stderr = (stderr + c.toString('utf8')).slice(-4000); });
      const kill = () => { try { child.kill('SIGKILL'); } catch { /* gone */ } };
      const timer = setTimeout(kill, timeoutMs);
      signal?.addEventListener('abort', kill, { once: true });
      child.on('error', (error) => { clearTimeout(timer); reject(new BlendRenderError(`could not start git: ${error.message}`, { code: 'TOOL_NOT_CONFIGURED', status: 503, retryable: true })); });
      child.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', kill);
        const finish = () => {
          if (signal?.aborted) return reject(new BlendRenderError('canceled', { code: 'CANCELED' }));
          if (code !== 0) return reject(Object.assign(new BlendRenderError(`git ${args[0] === '-C' ? args[2] : args[0]} exited ${code}: ${stderr.trim().slice(-400)}`, { code: 'GIT_FAILED' }), { exitCode: code }));
          if (size > maxBytes) return reject(new BlendRenderError('git output exceeded its bound', { code: 'GIT_FAILED' }));
          resolve(Buffer.concat(chunks));
        };
        if (sink) sink.end(finish); else finish();
      });
    });
  }
  return run;
}

function underPrefix(rel, prefixes) {
  return prefixes.some((p) => rel === p || rel.startsWith(`${p}/`));
}

// Fetch the commit if the clone lacks it, then confirm it is a commit.
export async function ensureCommit(git, repo, commit, { signal } = {}) {
  const has = async () => { try { await git(['-C', repo.gitDir, 'cat-file', '-e', `${commit}^{commit}`], { signal }); return true; } catch (e) { if (e.code === 'CANCELED') throw e; return false; } };
  if (await has()) return { fetched: false };
  try {
    await git(['-C', repo.gitDir, 'fetch', '--no-tags', '--no-recurse-submodules', '--quiet', repo.remote, commit], { signal, timeoutMs: 1_800_000 });
  } catch (error) {
    if (error.code === 'CANCELED') throw error;
    throw new BlendRenderError(`could not fetch ${commit.slice(0, 12)} from ${repo.remote}: ${error.message}`, { code: 'COMMIT_FETCH_FAILED', status: 503, retryable: true });
  }
  if (!(await has())) throw new BlendRenderError(`commit ${commit} is not in repository ${repo.id}`, { code: 'COMMIT_NOT_FOUND', status: 422 });
  return { fetched: true };
}

export async function blobAt(git, repo, commit, rel, { signal } = {}) {
  try {
    const out = await git(['-C', repo.gitDir, 'rev-parse', '--verify', '--quiet', `${commit}:${rel}`], { signal });
    const blob = out.toString('utf8').trim();
    const type = (await git(['-C', repo.gitDir, 'cat-file', '-t', blob], { signal })).toString('utf8').trim();
    if (type !== 'blob') throw new Error(`${rel} is a ${type}`);
    return blob;
  } catch (error) {
    if (error.code === 'CANCELED') throw error;
    throw new BlendRenderError(`${rel} is not a file at ${commit.slice(0, 12)}`, { code: 'BLEND_NOT_AT_COMMIT', status: 422 });
  }
}

// Write the files of one folder (recursively) at the commit into dest,
// blob by blob. Symlinks and submodules are skipped; counts and bytes are
// bounded by the repository's config.
export async function materializeFolder(git, repo, commit, folder, dest, { signal } = {}) {
  const out = await git(['-C', repo.gitDir, 'ls-tree', '-r', '-l', '-z', commit, '--', `${folder}/`], { signal });
  const entries = out.toString('utf8').split('\0').filter(Boolean).map((line) => {
    const tab = line.indexOf('\t');
    const [mode, type, sha, size] = line.slice(0, tab).split(/\s+/);
    return { mode, type, sha, size: Number(size), path: line.slice(tab + 1) };
  });
  const files = entries.filter((e) => e.type === 'blob' && e.mode !== '120000' && isRelativeProjectPath(e.path) && underPrefix(e.path, [folder]));
  const total = files.reduce((n, e) => n + (Number.isFinite(e.size) ? e.size : 0), 0);
  if (files.length > repo.maxFiles) throw new BlendRenderError(`${folder} has ${files.length} files at the commit, over this repository's bound of ${repo.maxFiles}`, { code: 'SOURCE_TOO_LARGE', status: 422 });
  if (total > repo.maxBytes) throw new BlendRenderError(`${folder} is ${total} bytes at the commit, over this repository's bound of ${repo.maxBytes}`, { code: 'SOURCE_TOO_LARGE', status: 422 });
  for (const file of files) {
    const target = path.resolve(dest, ...file.path.split('/'));
    const relative = path.relative(dest, target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new BlendRenderError(`${file.path} escapes the source folder`, { code: 'PATH_REFUSED', status: 400 });
    fs.mkdirSync(path.dirname(target), { recursive: true });
    await git(['-C', repo.gitDir, 'cat-file', 'blob', file.sha], { toFile: target, signal });
  }
  return { files: files.length, bytes: total, skipped: entries.length - files.length };
}

export function listStills(dir) {
  try { return fs.readdirSync(dir).filter((f) => IMAGE_EXT.test(f) && fs.statSync(path.join(dir, f)).isFile()).sort(); } catch { return []; }
}

export function readGuardReport(file) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return doc?.schema === GPU_GUARD_SCHEMA ? doc : null;
  } catch { return null; }
}

// The device check. With require_gpu, the guard must have found an enabled
// GPU of the configured type (and name), at least one render must have run,
// and every render must have been Cycles on the GPU. Anything else fails
// the job: there is no silent CPU fallback.
export function verifyGuard(report, { requireGpu, requireDevice = null } = {}) {
  if (!report) return { pass: false, detail: 'the GPU guard wrote no receipt' };
  const renders = Array.isArray(report.renders) ? report.renders : [];
  const enabled = (report.devices || []).filter((d) => d.use && d.type !== 'CPU');
  if (!requireGpu) return { pass: renders.length > 0, detail: `${renders.length} renders; GPU not required (${enabled.map((d) => d.name).join(', ') || 'no GPU enabled'})`, measured: { renders: renders.length } };
  if (report.gpu_ready !== true) return { pass: false, detail: report.error || 'no GPU device was enabled' };
  if (requireDevice && !enabled.some((d) => String(d.name).includes(requireDevice))) return { pass: false, detail: `no enabled GPU matches ${requireDevice} (enabled: ${enabled.map((d) => d.name).join(', ') || 'none'})` };
  if (!renders.length) return { pass: false, detail: 'no render ran' };
  const off = renders.filter((r) => r.engine !== 'CYCLES' || r.device !== 'GPU');
  if (off.length) return { pass: false, detail: `${off.length} of ${renders.length} renders did not run as Cycles on the GPU (first: ${off[0].engine}/${off[0].device} in ${off[0].scene})` };
  return { pass: true, detail: `${renders.length} Cycles renders on ${report.compute_device_type}: ${enabled.map((d) => d.name).join(', ')}`, measured: { renders: renders.length, compute_device_type: report.compute_device_type, devices: enabled.map((d) => d.name) } };
}
