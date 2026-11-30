/* ============================================================
   mccluster-production/1 — THE PRODUCTION JOB CONTRACT.

   One contract for script, performance capture, reaction editing,
   assets, Blender and Unreal. Creator Suite and the Core MCP reach the
   same job service (service.mjs) with these schemas; workers on owned
   machines lease the jobs over the existing signed compute protocol
   (mccluster-compute/1, docs/control-plane/COMPUTE-NODE-PROTOCOL.md)
   and answer with the output manifests below.

   Pure module: no I/O, no clock unless passed in. Everything a worker
   runs is a NAMED action with typed fields; there is no field anywhere
   in these schemas that carries a command, a script or code.

   Contract: docs/control-plane/PRODUCTION-PIPELINE.md
   ============================================================ */

import crypto from 'node:crypto';

export const PRODUCTION_PROTOCOL = 'mccluster-production/1';
export const SHOT_RENDER_SCHEMA = 'mccluster-shot-render/1';
export const RENDER_OUTPUT_SCHEMA = 'mccluster-render-output/1';
export const FACETRACK_SCHEMA = 'mccluster-facetrack/1';
export const TRANSCRIPT_SCHEMA = 'mccluster-transcript/1';
export const SHOT_EXPORT_SCHEMA = 'mccluster-shot-export/1';
export const BLEND_RENDER_SCHEMA = 'mccluster-blend-render/1';

// Named worker capabilities. Each is owned-only (protocol.mjs): a node
// whose enrolment did not record trust 'owned' can never lease one, so
// recordings, likeness and unreleased material stay on owned machines.
export const WORKER_CAPABILITIES = Object.freeze({
  'render.unreal': 'production.render.unreal',
  'render.blender': 'production.render.blender',
  facetrack: 'production.facetrack.mediapipe',
  transcript: 'production.transcript.whisper',
  // Stills from a .blend committed to a configured Git repository, at one
  // commit, on a GPU node (Cycles). Its own capability so a node opts in
  // separately from the shot pipeline's Blender fallback.
  'blend_render': 'production.blend.cycles'
});
export const PRODUCTION_WORKER_CAPABILITIES = Object.freeze(Object.values(WORKER_CAPABILITIES));

export const JOB_KINDS = Object.freeze(['render', 'facetrack', 'transcript', 'blend_render']);
export const ENGINES = Object.freeze(['unreal', 'blender']);
export const JOB_STATUSES = Object.freeze(['queued', 'running', 'succeeded', 'failed', 'canceled', 'cancel_requested']);
export const ROLES_THAT_SUBMIT = Object.freeze(['owner', 'editor']);
export const ROLES_THAT_READ = Object.freeze(['owner', 'editor', 'viewer']);

// Bounds. A first-proof shot is 5 s; nothing on this contract renders
// more than 20 s per job (an episode is many shot jobs, never one).
export const BOUNDS = Object.freeze({
  minDurationS: 0.5,
  maxDurationS: 20,
  fps: [24, 25, 30, 48, 50, 60],
  minEdge: 64,
  maxEdge: 3840,
  maxAttempts: 3,
  maxTake: 999,
  maxPathChars: 400,
  maxNoteChars: 2000,
  maxChecks: 16
});

export const PROJECT_ID = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const SHOT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const ACTOR_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const ASSET_ID = /^[a-z0-9][a-z0-9_.-]{0,127}$/;
export const SHA256 = /^[a-f0-9]{64}$/;
// Approved Unreal ids. A job names a project and a Level Sequence by id
// only; the worker maps each id to files through its owner's registry.
export const UNREAL_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
// A project-relative path: forward slashes, no drive, no leading slash,
// no '..' segment, no NUL, a short allowlist of characters. Workers
// resolve it under the project root THEY were configured with; a job can
// never name an absolute path on a machine.
const REL_PATH = /^(?!\/)(?![A-Za-z]:)[A-Za-z0-9 _.,()+-]+(?:\/[A-Za-z0-9 _.,()+-]+)*$/;
// Unreal engine versions the adapter in tools/production/unreal supports.
export const UNREAL_SUPPORTED = Object.freeze({ major: 5, minMinor: 4, maxMinor: 8 });

export class ProductionContractError extends Error {
  constructor(message, { code = 'PRODUCTION_INVALID', status = 400, errors = [] } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.errors = errors;
    this.retryable = false;
  }
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Canonical JSON: sorted keys, no whitespace. The manifest hash is the
// version of a job's input; the same input always hashes the same.
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw new ProductionContractError('non-finite number in manifest');
  return JSON.stringify(value ?? null);
}

export function manifestHash(manifest) {
  return crypto.createHash('sha256').update(canonicalJson(manifest)).digest('hex');
}

export function isRelativeProjectPath(value) {
  const text = String(value ?? '');
  if (!text || text.length > BOUNDS.maxPathChars || text.includes('\0') || text.includes('\\')) return false;
  if (!REL_PATH.test(text)) return false;
  return !text.split('/').some((segment) => segment === '..' || segment === '.' || segment === '');
}

function str(value, max = 200) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function int(value) {
  const n = Number(value);
  return Number.isInteger(n) ? n : NaN;
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function relPath(value, label, errors) {
  if (!isRelativeProjectPath(value)) { errors.push(`${label} must be a project-relative path`); return null; }
  return value;
}

function hashOrNull(value, label, errors) {
  if (value == null || value === '') return null;
  if (!SHA256.test(String(value))) { errors.push(`${label} must be a lowercase sha256 hex`); return null; }
  return String(value);
}

/* ---------- shot render input manifest ---------- */

// The normalized manifest is what is hashed and what a worker receives.
// Unknown fields are dropped, so nothing outside this list reaches a
// worker (and nothing can smuggle a command into one).
export function normalizeShotRender(raw) {
  const errors = [];
  if (!isObject(raw)) throw new ProductionContractError('shot render manifest must be an object');
  if (raw.schema !== undefined && raw.schema !== SHOT_RENDER_SCHEMA) errors.push(`schema must be ${SHOT_RENDER_SCHEMA}`);
  const projectId = str(raw.project_id, 64);
  if (!PROJECT_ID.test(projectId)) errors.push('project_id is invalid');
  const shotId = str(raw.shot_id, 64);
  if (!SHOT_ID.test(shotId)) errors.push('shot_id is invalid');
  const take = int(raw.take ?? 1);
  if (!(take >= 1 && take <= BOUNDS.maxTake)) errors.push(`take must be an integer 1..${BOUNDS.maxTake}`);
  const engine = str(raw.engine || 'unreal', 20);
  if (!ENGINES.includes(engine)) errors.push(`engine must be one of ${ENGINES.join(', ')}`);

  const frames = isObject(raw.frames) ? raw.frames : {};
  const fps = int(frames.fps ?? 24);
  const start = int(frames.start);
  const end = int(frames.end);
  if (!BOUNDS.fps.includes(fps)) errors.push(`frames.fps must be one of ${BOUNDS.fps.join(', ')}`);
  if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) errors.push('frames.start and frames.end must be integers with end >= start');
  const count = Number.isInteger(start) && Number.isInteger(end) ? end - start + 1 : NaN;
  // The editorial cut inside the rendered range (handles outside it hold
  // the cut's visibility state, so a prop swap at a cut does not pop).
  let cut = null;
  if (frames.cut != null) {
    const cs = int(frames.cut?.start);
    const ce = int(frames.cut?.end);
    if (!Number.isInteger(cs) || !Number.isInteger(ce) || ce < cs || cs < start || ce > end) errors.push('frames.cut must be a range inside frames.start..frames.end');
    else cut = { start: cs, end: ce };
  }
  const duration = Number.isFinite(count) && fps ? count / fps : NaN;
  if (Number.isFinite(duration) && (duration < BOUNDS.minDurationS || duration > BOUNDS.maxDurationS)) {
    errors.push(`shot duration ${duration.toFixed(3)} s is outside ${BOUNDS.minDurationS}..${BOUNDS.maxDurationS} s`);
  }

  const resolution = isObject(raw.resolution) ? raw.resolution : {};
  const width = int(resolution.width ?? 720);
  const height = int(resolution.height ?? 1280);
  for (const [label, v] of [['resolution.width', width], ['resolution.height', height]]) {
    if (!(v >= BOUNDS.minEdge && v <= BOUNDS.maxEdge) || v % 2) errors.push(`${label} must be an even integer ${BOUNDS.minEdge}..${BOUNDS.maxEdge}`);
  }

  // Sequence mode: render an approved, already-built Level Sequence in an
  // approved Unreal project (the proven in-editor path). No master, no
  // export, no build: the job names the two ids and the shot range.
  let unrealRef = null;
  if (raw.unreal != null) {
    if (!isObject(raw.unreal)) errors.push('unreal must be an object');
    else {
      const projectRef = str(raw.unreal.project_id, 64);
      const sequenceRef = str(raw.unreal.sequence_id, 64);
      if (!UNREAL_ID.test(projectRef)) errors.push('unreal.project_id is invalid');
      if (!UNREAL_ID.test(sequenceRef)) errors.push('unreal.sequence_id is invalid');
      unrealRef = { project_id: projectRef, sequence_id: sequenceRef };
      if (engine !== 'unreal') errors.push('unreal.project_id and unreal.sequence_id need engine unreal');
    }
  }

  const source = isObject(raw.source) ? raw.source : {};
  const sourceOptional = Boolean(unrealRef) && source.master == null;
  const normalizedSource = {
    master: sourceOptional ? null : relPath(source.master, 'source.master', errors),
    master_sha256: hashOrNull(source.master_sha256, 'source.master_sha256', errors),
    set_asset: source.set_asset == null ? null : (ASSET_ID.test(str(source.set_asset, 128)) ? str(source.set_asset, 128) : (errors.push('source.set_asset is invalid'), null)),
    set_version: source.set_version == null ? null : int(source.set_version),
    export_id: source.export_id == null ? null : (ASSET_ID.test(str(source.export_id, 128)) ? str(source.export_id, 128) : (errors.push('source.export_id is invalid'), null)),
    camera: str(source.camera, 120) || null,
    // Object names in the master: the set's root (exported static, in
    // world space), the subjects' rig roots and the props (exported as
    // moving parts with per-frame transforms). Names, never paths.
    set_root: str(source.set_root, 120) || null,
    subjects: Array.isArray(source.subjects) ? source.subjects.map((s) => str(s, 120)).filter(Boolean).slice(0, 64) : [],
    props: Array.isArray(source.props) ? source.props.map((s) => str(s, 160)).filter(Boolean).slice(0, 64) : []
  };
  if (normalizedSource.set_version != null && !(normalizedSource.set_version >= 1)) errors.push('source.set_version must be a positive integer');
  if (!normalizedSource.camera && !unrealRef) errors.push('source.camera is required');

  const audio = raw.audio == null ? null : (isObject(raw.audio) ? {
    path: relPath(raw.audio.path, 'audio.path', errors),
    sha256: hashOrNull(raw.audio.sha256, 'audio.sha256', errors),
    offset_s: Number.isFinite(num(raw.audio.offset_s ?? 0)) ? num(raw.audio.offset_s ?? 0) : (errors.push('audio.offset_s must be a number'), 0),
    line_id: str(raw.audio.line_id, 64) || null
  } : (errors.push('audio must be an object'), null));

  const actors = Array.isArray(raw.actors) ? raw.actors : [];
  const normalizedActors = actors.slice(0, 16).map((actor, i) => {
    const id = str(actor?.id, 64);
    if (!ACTOR_ID.test(id)) errors.push(`actors[${i}].id is invalid`);
    const pose = str(actor?.pose, 40) || null;
    const performance = actor?.performance == null ? null : str(actor.performance, 128);
    return { id, pose, performance };
  });

  const checks = isObject(raw.checks) ? raw.checks : {};
  const normalizedChecks = {
    scale: checks.scale !== false,
    framing: checks.framing !== false,
    phone_grip: checks.phone_grip === true,
    timing: checks.timing !== false,
    expect_duration_s: checks.expect_duration_s == null ? null : num(checks.expect_duration_s),
    subject_height_m: checks.subject_height_m == null ? null : num(checks.subject_height_m)
  };
  if (normalizedChecks.expect_duration_s != null && !Number.isFinite(normalizedChecks.expect_duration_s)) errors.push('checks.expect_duration_s must be a number');

  const retakeOf = raw.retake_of == null ? null : str(raw.retake_of, 64);
  const note = str(raw.note, BOUNDS.maxNoteChars) || null;

  if (errors.length) throw new ProductionContractError(`shot render manifest is invalid: ${errors[0]}`, { errors });
  return {
    schema: SHOT_RENDER_SCHEMA,
    project_id: projectId,
    episode: str(raw.episode, 64) || null,
    shot_id: shotId,
    take,
    engine,
    frames: { start, end, fps, count, duration_s: Number(duration.toFixed(6)), cut },
    resolution: { width, height },
    unreal: unrealRef,
    source: normalizedSource,
    audio,
    actors: normalizedActors,
    checks: normalizedChecks,
    retake_of: retakeOf,
    note
  };
}

/* ---------- face-track and transcript inputs (Shiloh) ---------- */

export function normalizeFacetrack(raw) {
  const errors = [];
  if (!isObject(raw)) throw new ProductionContractError('face-track manifest must be an object');
  const projectId = str(raw.project_id, 64);
  if (!PROJECT_ID.test(projectId)) errors.push('project_id is invalid');
  const actor = str(raw.actor_id, 64);
  if (!ACTOR_ID.test(actor)) errors.push('actor_id is invalid');
  const take = relPath(raw.take, 'take', errors);
  const tIn = num(raw.in_s);
  const tOut = num(raw.out_s);
  if (!(tIn >= 0 && tOut > tIn && tOut - tIn <= 600)) errors.push('in_s/out_s must be a range of at most 600 s');
  const selection = str(raw.selection_id || 'sel', 64);
  if (!SHOT_ID.test(selection)) errors.push('selection_id is invalid');
  if (errors.length) throw new ProductionContractError(`face-track manifest is invalid: ${errors[0]}`, { errors });
  return {
    schema: FACETRACK_SCHEMA,
    project_id: projectId,
    actor_id: actor,
    take,
    take_sha256: hashOrNull(raw.take_sha256, 'take_sha256', errors),
    in_s: tIn,
    out_s: tOut,
    selection_id: selection,
    fps: 24
  };
}

export function normalizeTranscript(raw) {
  const errors = [];
  if (!isObject(raw)) throw new ProductionContractError('transcript manifest must be an object');
  const projectId = str(raw.project_id, 64);
  if (!PROJECT_ID.test(projectId)) errors.push('project_id is invalid');
  const media = relPath(raw.media, 'media', errors);
  const language = str(raw.language || 'en', 8);
  if (!/^[a-z]{2,3}$/.test(language)) errors.push('language must be an ISO 639 code');
  const model = str(raw.model || 'large-v3-turbo', 40);
  if (!/^[a-z0-9.-]{2,40}$/.test(model)) errors.push('model is invalid');
  const actor = raw.actor_id == null ? null : str(raw.actor_id, 64);
  if (actor != null && !ACTOR_ID.test(actor)) errors.push('actor_id is invalid');
  if (errors.length) throw new ProductionContractError(`transcript manifest is invalid: ${errors[0]}`, { errors });
  return {
    schema: TRANSCRIPT_SCHEMA,
    project_id: projectId,
    media,
    media_sha256: hashOrNull(raw.media_sha256, 'media_sha256', []),
    actor_id: actor,
    language,
    model,
    word_timestamps: raw.word_timestamps !== false
  };
}

/* ---------- committed .blend render input (GPU stills) ---------- */

// mccluster-blend-render/1: render stills from a .blend that is committed
// to a Git repository the worker's owner configured, at one exact commit.
// Two modes, both named:
//   cameras  the fixed adapter tools/production/blender/render_cameras.py
//            renders each named camera of the scene;
//   recipe   a render script the project approved by id AND the worker's
//            owner pinned to one exact Git blob (its content), with typed
//            options the worker checks against the pin.
// Neither carries a script, a command, an argument list or a machine path:
// the repository, recipe and node are ids, the .blend is a repo-relative
// path at a full commit sha.
export const BLEND_RENDER_BOUNDS = Object.freeze({
  maxCameras: 64,
  minSamples: 1,
  maxSamples: 4096,
  maxOptions: 16,
  maxListItems: 64,
  maxOptionChars: 200
});
export const REPO_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
export const RECIPE_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
export const NODE_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
export const COMMIT_SHA = /^[a-f0-9]{40}$/;
export const GIT_BLOB = /^[a-f0-9]{40}$/;
// Blender object names the adapters accept for cameras and recipe list
// items: letters, digits, '_', '.', '-'; no spaces, quotes or separators.
export const BLENDER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/;
const OPTION_KEY = /^[a-z][a-z0-9_]{0,31}$/;
// Recipe option values: a bounded token (letters, digits and _ . , x -).
// The worker validates each against the owner's declared type and range.
const OPTION_TOKEN = /^[A-Za-z0-9_.,x-]{1,200}$/;
// Option names the worker sets itself; a job can never choose them.
export const RESERVED_RECIPE_OPTIONS = Object.freeze(['outdir', 'out', 'output', 'blend', 'python', 'script']);

export function normalizeBlendRender(raw) {
  const errors = [];
  if (!isObject(raw)) throw new ProductionContractError('blend render manifest must be an object');
  const projectId = str(raw.project_id, 64);
  if (!PROJECT_ID.test(projectId)) errors.push('project_id is invalid');
  const renderId = str(raw.render_id, 64);
  if (!SHOT_ID.test(renderId)) errors.push('render_id must be a short slug (a-z, 0-9, _ and -)');
  const repository = str(raw.repository, 64);
  if (!REPO_ID.test(repository)) errors.push('repository must be the id of a repository the worker is configured with');
  const commit = str(raw.commit, 64).toLowerCase();
  if (!COMMIT_SHA.test(commit)) errors.push('commit must be a full 40-character commit sha (no branch names: a branch moves)');
  const blend = isRelativeProjectPath(raw.blend) && /\.blend$/i.test(raw.blend) ? raw.blend : null;
  if (!blend) errors.push('blend must be a repo-relative path to a .blend');
  const blendBlob = raw.blend_blob == null || raw.blend_blob === '' ? null : String(raw.blend_blob).toLowerCase();
  if (blendBlob != null && !GIT_BLOB.test(blendBlob)) errors.push('blend_blob must be a 40-character Git blob id');
  const hasCameras = Array.isArray(raw.cameras) && raw.cameras.length > 0;
  const hasRecipe = raw.recipe != null;
  if (hasCameras === hasRecipe) errors.push('name either cameras (render those cameras) or recipe (an approved render recipe), not both or neither');

  let cameras = null;
  if (hasCameras) {
    if (raw.cameras.length > BLEND_RENDER_BOUNDS.maxCameras) errors.push(`at most ${BLEND_RENDER_BOUNDS.maxCameras} cameras per job`);
    cameras = [...new Set(raw.cameras.slice(0, BLEND_RENDER_BOUNDS.maxCameras).map((c) => String(c ?? '')))];
    for (const c of cameras) if (!BLENDER_NAME.test(c)) errors.push(`camera ${JSON.stringify(c).slice(0, 80)} is not a plain Blender object name`);
  }

  let recipe = null;
  if (hasRecipe) {
    if (!isObject(raw.recipe)) errors.push('recipe must be an object { id, options }');
    else {
      const id = str(raw.recipe.id, 64);
      if (!RECIPE_ID.test(id)) errors.push('recipe.id is invalid');
      const options = {};
      const rawOptions = raw.recipe.options == null ? {} : raw.recipe.options;
      if (!isObject(rawOptions)) errors.push('recipe.options must be an object');
      else {
        const entries = Object.entries(rawOptions);
        if (entries.length > BLEND_RENDER_BOUNDS.maxOptions) errors.push(`at most ${BLEND_RENDER_BOUNDS.maxOptions} recipe options`);
        for (const [key, value] of entries.slice(0, BLEND_RENDER_BOUNDS.maxOptions)) {
          if (!OPTION_KEY.test(key)) { errors.push(`recipe option ${JSON.stringify(key).slice(0, 40)} is not a plain name`); continue; }
          if (RESERVED_RECIPE_OPTIONS.includes(key)) { errors.push(`recipe option ${key} is set by the worker`); continue; }
          if (Number.isInteger(value)) options[key] = value;
          else if (typeof value === 'string' && OPTION_TOKEN.test(value)) options[key] = value;
          else if (Array.isArray(value) && value.length && value.length <= BLEND_RENDER_BOUNDS.maxListItems && value.every((v) => typeof v === 'string' && BLENDER_NAME.test(v))) options[key] = [...value];
          else errors.push(`recipe option ${key} must be an integer, a short token, or a list of plain names`);
        }
      }
      recipe = { id, options };
    }
  }

  const samples = raw.samples == null ? null : int(raw.samples);
  if (samples != null && !(samples >= BLEND_RENDER_BOUNDS.minSamples && samples <= BLEND_RENDER_BOUNDS.maxSamples)) errors.push(`samples must be ${BLEND_RENDER_BOUNDS.minSamples}..${BLEND_RENDER_BOUNDS.maxSamples}`);
  if (hasRecipe && raw.samples != null) errors.push('a recipe takes samples in recipe.options');
  let resolution = null;
  if (raw.resolution != null) {
    if (hasRecipe) errors.push('a recipe takes its resolution in recipe.options');
    const width = int(raw.resolution?.width);
    const height = int(raw.resolution?.height);
    if (!(width >= BOUNDS.minEdge && width <= 7680 && height >= BOUNDS.minEdge && height <= 7680)) errors.push(`resolution must be ${BOUNDS.minEdge}..7680 on each edge`);
    resolution = { width, height };
  }
  const node = raw.node == null || raw.node === '' ? null : str(raw.node, 64);
  if (node != null && !NODE_ID.test(node)) errors.push('node must be a node site id (for example prime)');
  const note = str(raw.note, BOUNDS.maxNoteChars) || null;
  if (errors.length) throw new ProductionContractError(`blend render manifest is invalid: ${errors[0]}`, { errors });
  return {
    schema: BLEND_RENDER_SCHEMA,
    project_id: projectId,
    render_id: renderId,
    repository,
    commit,
    blend,
    blend_blob: blendBlob,
    mode: cameras ? 'cameras' : 'recipe',
    cameras,
    recipe,
    samples: cameras ? (samples ?? 64) : null,
    resolution: cameras ? resolution : null,
    node,
    // A GPU job never falls back to the CPU: the worker fails it instead.
    require_gpu: raw.require_gpu !== false,
    note
  };
}

// Checks against the project record. The .blend must be an approved
// repo_blend asset of this project in this repository; a recipe must be an
// approved blender_recipe asset (and, when the record lists blends, for
// this one). The worker checks its own pins again.
export function validateBlendRenderAgainstProject(manifest, project) {
  const errors = [];
  const warnings = [];
  if (!project) return { ok: false, errors: ['project not found'], warnings };
  if (project.id !== manifest.project_id) errors.push('manifest project_id does not match the project');
  if (project.status && project.status !== 'active') errors.push(`project is ${project.status}`);
  const assets = Array.isArray(project.assets) ? project.assets : [];
  const blend = assets.find((a) => a?.kind === 'repo_blend' && a.path === manifest.blend && (isObject(a.metadata) ? a.metadata.repository : null) === manifest.repository);
  if (!blend) errors.push(`${manifest.blend} in ${manifest.repository} is not a registered repo_blend asset of this project`);
  else if (blend.approved !== true) errors.push(`${manifest.blend} is not approved for rendering`);
  if (manifest.recipe) {
    const recipe = assets.find((a) => a?.kind === 'blender_recipe' && a.asset_id === manifest.recipe.id);
    const meta = isObject(recipe?.metadata) ? recipe.metadata : {};
    if (!recipe) errors.push(`recipe ${manifest.recipe.id} is not a registered blender_recipe asset of this project`);
    else if (recipe.approved !== true) errors.push(`recipe ${manifest.recipe.id} is not approved`);
    else if (meta.repository !== manifest.repository) errors.push(`recipe ${manifest.recipe.id} is not approved in repository ${manifest.repository}`);
    else if (Array.isArray(meta.blends) && meta.blends.length && !meta.blends.includes(manifest.blend)) errors.push(`recipe ${manifest.recipe.id} is not approved for ${manifest.blend}`);
  }
  if (!manifest.blend_blob) warnings.push('no blend_blob: the worker records the blob it found at the commit');
  if (!manifest.require_gpu) warnings.push('require_gpu is off: the worker may render on the CPU');
  return { ok: errors.length === 0, errors, warnings };
}

export function blendRenderJobKey(manifest) {
  return `blend:${manifest.project_id}:${manifest.render_id}:${manifest.commit.slice(0, 12)}:${manifestHash(manifest).slice(0, 24)}`;
}

// What the compute task requires of the node that claims it: an advertised
// GPU when the job requires one, and the named site when the job names a
// node. The scheduler matches these against the node's advertised
// features (requirements.features <@ advertised.features).
export function blendRenderRequirements(manifest) {
  const features = {};
  if (manifest.require_gpu) features.gpu = true;
  if (manifest.node) features.site = manifest.node;
  return Object.keys(features).length ? { features } : {};
}

/* ---------- shot validation against the project record ---------- */

// Checks that need the project record (assets, consents, shots). Pure:
// the caller hands in what the store returned. Returns errors (the job
// must not be queued) and warnings (it may, the reply says why).
export function validateShotAgainstProject(manifest, project) {
  const errors = [];
  const warnings = [];
  if (!project) return { ok: false, errors: ['project not found'], warnings };
  if (project.id !== manifest.project_id) errors.push('manifest project_id does not match the project');
  if (project.status && project.status !== 'active') errors.push(`project is ${project.status}`);

  const assets = Array.isArray(project.assets) ? project.assets : [];
  const byPath = new Map(assets.filter((a) => a?.path).map((a) => [a.path, a]));
  const master = manifest.source.master ? byPath.get(manifest.source.master) : null;
  if (manifest.unreal) {
    // The sequence must be registered and approved for this project, in the
    // Unreal project the job names, and (when the record lists shots) for
    // this shot. The worker checks the same ids against its own registry.
    const sequence = assets.find((a) => a?.kind === 'unreal_sequence' && a.asset_id === manifest.unreal.sequence_id);
    const meta = isObject(sequence?.metadata) ? sequence.metadata : {};
    if (!sequence) errors.push(`Unreal sequence ${manifest.unreal.sequence_id} is not a registered project asset`);
    else if (sequence.approved !== true) errors.push(`Unreal sequence ${manifest.unreal.sequence_id} is not approved`);
    else if (meta.unreal_project_id !== manifest.unreal.project_id) errors.push(`Unreal sequence ${manifest.unreal.sequence_id} is not approved in Unreal project ${manifest.unreal.project_id}`);
    else if (Array.isArray(meta.shot_ids) && meta.shot_ids.length && !meta.shot_ids.includes(manifest.shot_id)) errors.push(`Unreal sequence ${manifest.unreal.sequence_id} is not approved for shot ${manifest.shot_id}`);
    else if (Number.isInteger(meta.frame_start) && Number.isInteger(meta.frame_end) && (manifest.frames.start < meta.frame_start || manifest.frames.end > meta.frame_end)) {
      errors.push(`frames ${manifest.frames.start}-${manifest.frames.end} are outside the approved range of ${manifest.unreal.sequence_id} (${meta.frame_start}-${meta.frame_end})`);
    }
  }
  if (!manifest.source.master) {
    if (!manifest.unreal) errors.push('source.master is required');
  } else if (!master) errors.push(`master ${manifest.source.master} is not a registered project asset`);
  else {
    if (master.kind !== 'master') errors.push(`${manifest.source.master} is registered as ${master.kind}, not a master`);
    if (manifest.source.master_sha256 && master.sha256 && master.sha256 !== manifest.source.master_sha256) {
      errors.push('source.master_sha256 does not match the registered master version');
    }
    if (master.editable === false) warnings.push('the master is marked read-only; the worker exports from it without saving');
  }
  if (manifest.source.set_asset) {
    const set = assets.find((a) => a.asset_id === manifest.source.set_asset && (manifest.source.set_version == null || a.version === manifest.source.set_version));
    if (!set) errors.push(`set ${manifest.source.set_asset}${manifest.source.set_version ? ` v${manifest.source.set_version}` : ''} is not registered`);
    else if (set.approved !== true) errors.push(`set ${set.asset_id} v${set.version} is not approved`);
  }
  if (manifest.audio) {
    const audio = byPath.get(manifest.audio.path);
    if (!audio) errors.push(`audio ${manifest.audio.path} is not a registered project asset`);
  }

  // Consent: every actor whose performance or likeness drives the shot
  // must have an active consent that covers rendering in this project.
  const consents = Array.isArray(project.consents) ? project.consents : [];
  for (const actor of manifest.actors) {
    const consent = consents.find((c) => c.actor_id === actor.id && !c.revoked_at);
    const needs = actor.performance ? 'performance' : 'likeness';
    if (!consent) {
      if (actor.performance) errors.push(`actor ${actor.id} has no active consent for a captured performance`);
      else warnings.push(`actor ${actor.id} has no consent record; only a provisional stand-in may be rendered`);
      continue;
    }
    const scope = Array.isArray(consent.scope) ? consent.scope : [];
    if (!scope.includes('render') && !scope.includes(needs)) errors.push(`actor ${actor.id} consent does not cover ${needs} rendering`);
  }

  // Shot record: frames inside the shot's registered range, if any.
  const shots = Array.isArray(project.shots) ? project.shots : [];
  const shot = shots.find((s) => s.shot_id === manifest.shot_id);
  // Sequence mode counts frames in the Level Sequence's own timeline,
  // bounded by the approved range above, not the episode's.
  if (manifest.unreal) {
    if (!shot) warnings.push(`shot ${manifest.shot_id} has no shot record`);
  } else if (shot && Number.isInteger(shot.start_frame) && Number.isInteger(shot.end_frame)) {
    if (manifest.frames.end < shot.start_frame || manifest.frames.start > shot.end_frame) {
      errors.push(`frames ${manifest.frames.start}-${manifest.frames.end} do not overlap shot ${shot.shot_id} (${shot.start_frame}-${shot.end_frame})`);
    } else if (manifest.frames.start < shot.start_frame || manifest.frames.end > shot.end_frame) {
      warnings.push(`frames extend past the cut of ${shot.shot_id} (${shot.start_frame}-${shot.end_frame}) for handles`);
    }
  } else if (!shot) warnings.push(`shot ${manifest.shot_id} has no shot record; frames are taken as given`);

  if (manifest.checks.expect_duration_s != null && Math.abs(manifest.checks.expect_duration_s - manifest.frames.duration_s) > 1 / manifest.frames.fps) {
    errors.push(`frames give ${manifest.frames.duration_s} s, expected ${manifest.checks.expect_duration_s} s`);
  }
  if (manifest.checks.phone_grip && !manifest.source.props.length) errors.push('checks.phone_grip needs the phone in source.props');
  if (manifest.engine === 'unreal' && !manifest.unreal && !manifest.source.export_id) warnings.push('no export_id: the worker exports a new version of the set and shot from the master first');
  return { ok: errors.length === 0, errors, warnings };
}

/* ---------- job keys, retakes, idempotency ---------- */

// One render job per (project, shot, take, input version). The same
// manifest submitted twice is the same job; a changed manifest for the
// same take is a conflict the caller must resolve by taking a new take.
export function renderJobKey(manifest) {
  return `render:${manifest.project_id}:${manifest.shot_id}:t${manifest.take}:${manifestHash(manifest).slice(0, 24)}`;
}

export function computeIdempotencyKey(jobKey) {
  return `production:${crypto.createHash('sha256').update(jobKey).digest('hex').slice(0, 48)}`;
}

// A retake re-renders exactly one shot: the shot of the job it retakes.
// Returns the next take's manifest, or throws when the caller tries to
// widen it to another shot or project.
export function planRetake(previousJob, changes = {}) {
  if (!previousJob?.manifest) throw new ProductionContractError('retake_of names no render job', { code: 'RETAKE_UNKNOWN', status: 404 });
  const prev = previousJob.manifest;
  if (changes.shot_id && changes.shot_id !== prev.shot_id) throw new ProductionContractError('a retake re-renders only its own shot', { code: 'RETAKE_SCOPE' });
  if (changes.project_id && changes.project_id !== prev.project_id) throw new ProductionContractError('a retake stays in its project', { code: 'RETAKE_SCOPE' });
  if (changes.unreal !== undefined) throw new ProductionContractError('a retake renders the same approved Unreal project and sequence', { code: 'RETAKE_SCOPE' });
  const allowed = ['source', 'audio', 'actors', 'checks', 'note', 'engine', 'resolution', 'frames'];
  const next = { ...prev };
  for (const key of allowed) if (changes[key] !== undefined) next[key] = isObject(prev[key]) && isObject(changes[key]) ? { ...prev[key], ...changes[key] } : changes[key];
  next.take = Math.max(prev.take, Number(previousJob.latest_take || prev.take)) + 1;
  next.retake_of = previousJob.id;
  if (next.frames) next.frames = { start: next.frames.start, end: next.frames.end, fps: next.frames.fps, cut: next.frames.cut || null };
  return normalizeShotRender(next);
}

/* ---------- compute task <-> production job ---------- */

export function workerCapabilityFor(kind, engine) {
  if (kind === 'render') return engine === 'blender' ? WORKER_CAPABILITIES['render.blender'] : WORKER_CAPABILITIES['render.unreal'];
  if (kind === 'facetrack') return WORKER_CAPABILITIES.facetrack;
  if (kind === 'transcript') return WORKER_CAPABILITIES.transcript;
  if (kind === 'blend_render') return WORKER_CAPABILITIES.blend_render;
  throw new ProductionContractError(`unknown job kind ${kind}`);
}

export function boundedAttempts(value) {
  const n = Math.floor(Number(value ?? 2));
  if (!Number.isFinite(n)) return 2;
  return Math.max(1, Math.min(BOUNDS.maxAttempts, n));
}

// Production status from the durable compute task. The task is the
// truth; the production row only adds the cancel request.
export function productionStatus(task, job = {}) {
  if (!task) return job.status || 'queued';
  if (task.status === 'canceled') return 'canceled';
  if (job.cancel_requested_at && ['leased', 'running'].includes(task.status)) return 'cancel_requested';
  if (job.cancel_requested_at && task.status === 'failed') return 'canceled';
  if (task.status === 'done') return task.output?.ok === false ? 'failed' : 'succeeded';
  if (task.status === 'failed') return 'failed';
  if (task.status === 'leased' || task.status === 'running') return 'running';
  return 'queued';
}

/* ---------- worker output manifest ---------- */

const OUTPUT_KINDS = new Set(['preview_mp4', 'frames', 'log', 'export', 'unreal_project', 'level_sequence', 'checks', 'curves', 'transcript', 'receipt', 'blend', 'render_result', 'still']);

export function validateRenderOutput(raw) {
  const errors = [];
  if (!isObject(raw)) throw new ProductionContractError('worker output must be an object', { code: 'OUTPUT_INVALID' });
  if (raw.schema !== RENDER_OUTPUT_SCHEMA) errors.push(`schema must be ${RENDER_OUTPUT_SCHEMA}`);
  const outputs = Array.isArray(raw.outputs) ? raw.outputs : [];
  const normalized = outputs.slice(0, 160).map((item, i) => {
    if (!OUTPUT_KINDS.has(item?.kind)) errors.push(`outputs[${i}].kind is not a known artifact kind`);
    if (typeof item?.path !== 'string' || !item.path || item.path.length > 1000) errors.push(`outputs[${i}].path is required`);
    if (item?.sha256 != null && !SHA256.test(item.sha256)) errors.push(`outputs[${i}].sha256 is invalid`);
    return {
      kind: item?.kind,
      path: String(item?.path || ''),
      project_path: isRelativeProjectPath(item?.project_path) ? item.project_path : null,
      sha256: item?.sha256 || null,
      bytes: Number.isFinite(Number(item?.bytes)) ? Number(item.bytes) : null,
      label: str(item?.label, 200) || null
    };
  });
  const checks = isObject(raw.checks) ? raw.checks : {};
  const normalizedChecks = {};
  for (const [name, value] of Object.entries(checks).slice(0, BOUNDS.maxChecks)) {
    normalizedChecks[name] = { pass: value?.pass === true, detail: str(value?.detail, 1000) || null, measured: isObject(value?.measured) ? value.measured : null };
  }
  if (errors.length) throw new ProductionContractError(`worker output is invalid: ${errors[0]}`, { code: 'OUTPUT_INVALID', errors });
  return {
    schema: RENDER_OUTPUT_SCHEMA,
    ok: raw.ok === true,
    simulated: raw.simulated === true,
    job_id: str(raw.job_id, 64) || null,
    shot_id: str(raw.shot_id, 64) || null,
    take: Number.isInteger(raw.take) ? raw.take : null,
    engine: isObject(raw.engine) ? {
      name: str(raw.engine.name, 40), version: str(raw.engine.version, 40), changelist: raw.engine.changelist ?? null, executable: str(raw.engine.executable, 400) || null
    } : null,
    worker: isObject(raw.worker) ? { node_id: str(raw.worker.node_id, 80) || null, hostname: str(raw.worker.hostname, 120) || null, adapter: str(raw.worker.adapter, 80) || null } : null,
    unreal: isObject(raw.unreal) ? {
      uproject: str(raw.unreal.uproject, 400) || null, map: str(raw.unreal.map, 300) || null, sequence: str(raw.unreal.sequence, 300) || null,
      project_id: str(raw.unreal.project_id, 64) || null, sequence_id: str(raw.unreal.sequence_id, 64) || null, mode: str(raw.unreal.mode, 40) || null
    } : null,
    // The device the engine actually rendered on, read from its own log.
    device: isObject(raw.device) ? {
      rhi: str(raw.device.rhi, 40) || null, adapter: str(raw.device.adapter, 200) || null, vendor_id: str(raw.device.vendor_id, 20) || null,
      driver: str(raw.device.driver, 120) || null, software: raw.device.software === true, gpu_verified: raw.device.gpu_verified === true,
      evidence: Array.isArray(raw.device.evidence) ? raw.device.evidence.slice(0, 12).map((line) => str(line, 300)) : []
    } : null,
    // A committed .blend render: what was rendered, by Git identity.
    source: isObject(raw.source) ? {
      repository: str(raw.source.repository, 64) || null,
      commit: COMMIT_SHA.test(String(raw.source.commit || '')) ? raw.source.commit : null,
      blend: isRelativeProjectPath(raw.source.blend) ? raw.source.blend : null,
      blend_blob: GIT_BLOB.test(String(raw.source.blend_blob || '')) ? raw.source.blend_blob : null,
      recipe: str(raw.source.recipe, 64) || null,
      recipe_blob: GIT_BLOB.test(String(raw.source.recipe_blob || '')) ? raw.source.recipe_blob : null
    } : null,
    output_dir: str(raw.output_dir, 1000) || null,
    outputs: normalized,
    checks: normalizedChecks,
    playback: isObject(raw.playback) ? {
      duration_s: Number.isFinite(Number(raw.playback.duration_s)) ? Number(raw.playback.duration_s) : null,
      frames: Number.isInteger(raw.playback.frames) ? raw.playback.frames : null,
      width: Number.isInteger(raw.playback.width) ? raw.playback.width : null,
      height: Number.isInteger(raw.playback.height) ? raw.playback.height : null,
      has_audio: raw.playback.has_audio === true,
      codec: str(raw.playback.codec, 40) || null,
      decoded_ok: raw.playback.decoded_ok === true
    } : null,
    error: raw.error ? str(raw.error, 4000) : null,
    started_at: str(raw.started_at, 40) || null,
    finished_at: str(raw.finished_at, 40) || null
  };
}

export function checksPassed(output) {
  const entries = Object.values(output?.checks || {});
  return entries.length > 0 && entries.every((check) => check.pass === true);
}
