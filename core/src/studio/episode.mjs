// McCluster Studio: the episode record and its timing.
//
// One episode authority (docs/fictional-city/EPISODE-PRODUCTION.md → "One episode
// authority"): an episode names its cast, its set and its shots; a shot names its
// camera and its dialogue lines. Approved audio decides a line's length, never an
// estimate: planShot() takes the measured line durations and returns the frame
// ranges the renderer and the mouth animation share. Everything here is pure, so
// the executor, the CLI and the tests read one implementation.

export const EPISODE_SCHEMA = 'mccluster-studio-episode/1';

const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const CAMERAS = new Set(['wide', 'medium', 'close', 'over', 'low', 'top']);
const MOVES = new Set(['static', 'push_in', 'pull_out', 'pan_left', 'pan_right', 'orbit']);
const SET_PRESETS = new Set(['room', 'street', 'stage', 'void']);
const LOOKS = new Set(['toon', 'flat']);

export const DEFAULTS = Object.freeze({
  fps: 24,
  render_fps: 12,
  render_size: [1280, 720],
  final_size: [1920, 1080],
  line_gap_s: 0.3,
  lead_in_s: 0.4,
  hold_s: 0.8,
  shot_without_lines_s: 3
});

const PALETTE = ['#e07a5f', '#3d85c6', '#81b29a', '#f2cc8f', '#9b5de5', '#f15bb5', '#00bbf9', '#bc6c25'];
const VOICES = ['af_heart', 'am_michael', 'af_bella', 'am_fenrir', 'bf_emma', 'bm_george', 'af_nicole', 'am_puck'];

export class EpisodeError extends Error {
  constructor(message, path) {
    super(path ? `${path}: ${message}` : message);
    this.name = 'EpisodeError';
    this.status = 400;
    this.code = 'STUDIO_EPISODE_INVALID';
    this.retryable = false;
  }
}

function fail(message, path) { throw new EpisodeError(message, path); }
function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }

function text(value, path, { max = 2000, required = true } = {}) {
  if (value == null || value === '') {
    if (required) fail('is required', path);
    return null;
  }
  if (typeof value !== 'string') fail('must be text', path);
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed && required) fail('is required', path);
  if (trimmed.length > max) fail(`must be at most ${max} characters`, path);
  return trimmed;
}

function id(value, path) {
  if (typeof value !== 'string' || !ID.test(value)) fail('must be a short id: lower-case letters, digits, - or _', path);
  return value;
}

function number(value, path, { min, max, fallback }) {
  if (value == null) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) fail(`must be a number from ${min} to ${max}`, path);
  return n;
}

function color(value, path, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string' || !HEX.test(value)) fail('must be a colour like #3d85c6', path);
  return value.toLowerCase();
}

function size(value, path, fallback) {
  if (value == null) return [...fallback];
  if (!Array.isArray(value) || value.length !== 2) fail('must be [width, height]', path);
  const [w, h] = value.map((v, i) => Math.round(number(v, `${path}[${i}]`, { min: 64, max: 7680 })));
  if (w % 2 || h % 2) fail('width and height must be even numbers (video encoders need them even)', path);
  return [w, h];
}

function mark(value, path, index, count) {
  if (value == null) {
    // Spread the cast across the stage, facing the camera, in cast order.
    const spread = count <= 1 ? 0 : -1.2 + (2.4 * index) / (count - 1);
    return [Number(spread.toFixed(3)), 0];
  }
  if (!Array.isArray(value) || value.length !== 2) fail('must be [x, y] in metres', path);
  return value.map((v, i) => number(v, `${path}[${i}]`, { min: -50, max: 50 }));
}

function normalizeCast(raw) {
  if (!Array.isArray(raw) || raw.length === 0) fail('needs at least one cast member', 'cast');
  if (raw.length > 8) fail('can hold at most 8 cast members per episode', 'cast');
  const seen = new Set();
  return raw.map((member, i) => {
    const path = `cast[${i}]`;
    if (!isObject(member)) fail('must be an object', path);
    const memberId = id(member.id, `${path}.id`);
    if (seen.has(memberId)) fail(`duplicate cast id ${memberId}`, path);
    seen.add(memberId);
    return {
      id: memberId,
      name: text(member.name ?? memberId, `${path}.name`, { max: 80 }),
      color: color(member.color, `${path}.color`, PALETTE[i % PALETTE.length]),
      skin: color(member.skin, `${path}.skin`, '#c68642'),
      height: number(member.height, `${path}.height`, { min: 0.6, max: 2.6, fallback: 1.7 }),
      voice: text(member.voice ?? VOICES[i % VOICES.length], `${path}.voice`, { max: 40 }),
      speed: number(member.speed, `${path}.speed`, { min: 0.5, max: 2, fallback: 1 }),
      mark: mark(member.mark, `${path}.mark`, i, raw.length)
    };
  });
}

function normalizeSet(raw, path, fallback) {
  const base = fallback || { preset: 'room', floor: '#5c4b3b', wall: '#e8dcc8', sky: '#9ec9e2', accent: '#c0392b' };
  if (raw == null) return { ...base };
  if (!isObject(raw)) fail('must be an object', path);
  const preset = raw.preset ?? base.preset;
  if (!SET_PRESETS.has(preset)) fail(`preset must be one of ${[...SET_PRESETS].join(', ')}`, `${path}.preset`);
  return {
    preset,
    floor: color(raw.floor, `${path}.floor`, base.floor),
    wall: color(raw.wall, `${path}.wall`, base.wall),
    sky: color(raw.sky, `${path}.sky`, base.sky),
    accent: color(raw.accent, `${path}.accent`, base.accent)
  };
}

function normalizeCamera(raw, path, castIds) {
  const value = raw ?? 'wide';
  if (typeof value !== 'string') fail('must be text like "wide", "close:ava" or "over:ava>ben"', path);
  const [kind, rest = ''] = value.split(':');
  if (!CAMERAS.has(kind)) fail(`must start with one of ${[...CAMERAS].join(', ')}`, path);
  if (kind === 'close') {
    if (!castIds.has(rest)) fail(`close needs a cast id, like close:${[...castIds][0]}`, path);
    return { kind, subject: rest };
  }
  if (kind === 'over') {
    const [from, to] = rest.split('>');
    if (!castIds.has(from) || !castIds.has(to) || from === to) fail('over needs two different cast ids, like over:ava>ben', path);
    return { kind, from, subject: to };
  }
  if (rest) fail(`${kind} takes no cast id`, path);
  return { kind };
}

function normalizeLines(raw, path, castIds) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) fail('must be a list', path);
  if (raw.length > 40) fail('can hold at most 40 lines per shot', path);
  return raw.map((line, i) => {
    const linePath = `${path}[${i}]`;
    if (!isObject(line)) fail('must be an object', linePath);
    if (!castIds.has(line.who)) fail(`who must be a cast id (${[...castIds].join(', ')})`, `${linePath}.who`);
    return {
      id: line.id == null ? `l${String(i + 1).padStart(2, '0')}` : id(line.id, `${linePath}.id`),
      who: line.who,
      text: text(line.text, `${linePath}.text`, { max: 600 })
    };
  });
}

function normalizeStill(raw, path) {
  if (raw == null) return null;
  if (!isObject(raw)) fail('must be an object', path);
  const image = text(raw.image, `${path}.image`, { max: 500 });
  if (/^[a-z]+:\/\//i.test(image)) fail('must be a file on this machine, not a web address', `${path}.image`);
  return { image, depth: number(raw.depth, `${path}.depth`, { min: 0, max: 1, fallback: 0.35 }) };
}

function normalizeAccent(raw, path) {
  if (raw == null) return null;
  if (!isObject(raw)) fail('must be an object', path);
  const workflow = text(raw.workflow, `${path}.workflow`, { max: 500 });
  if (/^[a-z]+:\/\//i.test(workflow)) fail('must be a workflow file on this machine', `${path}.workflow`);
  return {
    workflow,
    prompt: text(raw.prompt, `${path}.prompt`, { max: 2000 }),
    negative: text(raw.negative, `${path}.negative`, { max: 1000, required: false }) || '',
    seed: Math.floor(number(raw.seed, `${path}.seed`, { min: 0, max: 2 ** 31 - 1, fallback: 1 }))
  };
}

function normalizeShots(raw, castIds, episodeSet) {
  if (!Array.isArray(raw) || raw.length === 0) fail('needs at least one shot', 'shots');
  if (raw.length > 400) fail('can hold at most 400 shots per episode', 'shots');
  const seen = new Set();
  return raw.map((shot, i) => {
    const path = `shots[${i}]`;
    if (!isObject(shot)) fail('must be an object', path);
    const shotId = shot.id == null ? `sh${String(i + 1).padStart(3, '0')}` : id(shot.id, `${path}.id`);
    if (seen.has(shotId)) fail(`duplicate shot id ${shotId}`, path);
    seen.add(shotId);
    const move = shot.move ?? 'static';
    if (!MOVES.has(move)) fail(`must be one of ${[...MOVES].join(', ')}`, `${path}.move`);
    const lines = normalizeLines(shot.lines, `${path}.lines`, castIds);
    const still = normalizeStill(shot.still, `${path}.still`);
    const accent = normalizeAccent(shot.accent, `${path}.accent`);
    if (still && accent) fail('a shot is either a still or an accent, not both', path);
    const present = shot.cast == null ? [...castIds] : shot.cast;
    if (!Array.isArray(present) || present.some((c) => !castIds.has(c))) fail('must list cast ids', `${path}.cast`);
    for (const line of lines) {
      if (!present.includes(line.who)) fail(`${line.who} speaks but is not in this shot's cast`, `${path}.lines`);
    }
    const camera = normalizeCamera(shot.camera, `${path}.camera`, castIds);
    for (const who of [camera.subject, camera.from].filter(Boolean)) {
      if (!present.includes(who)) fail(`${who} is framed but not in this shot's cast`, `${path}.camera`);
    }
    return {
      id: shotId,
      scene: shot.scene == null ? 'sc01' : id(shot.scene, `${path}.scene`),
      camera,
      move,
      cast: present,
      set: normalizeSet(shot.set, `${path}.set`, episodeSet),
      lines,
      hold_s: number(shot.hold_s, `${path}.hold_s`, { min: 0, max: 10, fallback: DEFAULTS.hold_s }),
      duration_s: shot.duration_s == null ? null : number(shot.duration_s, `${path}.duration_s`, { min: 0.5, max: 120 }),
      action: text(shot.action, `${path}.action`, { max: 500, required: false }),
      still,
      accent
    };
  });
}

// Validate and fill defaults. Throws EpisodeError naming the first bad field.
export function normalizeEpisode(raw) {
  if (!isObject(raw)) fail('an episode must be a JSON object');
  if (raw.schema != null && raw.schema !== EPISODE_SCHEMA) fail(`schema must be ${EPISODE_SCHEMA}`, 'schema');
  const style = isObject(raw.style) ? raw.style : {};
  const look = style.look ?? 'toon';
  if (!LOOKS.has(look)) fail(`must be one of ${[...LOOKS].join(', ')}`, 'style.look');
  const fps = Math.round(number(raw.fps, 'fps', { min: 12, max: 60, fallback: DEFAULTS.fps }));
  const renderFps = Math.round(number(raw.render_fps, 'render_fps', { min: 6, max: 60, fallback: DEFAULTS.render_fps }));
  if (fps % renderFps !== 0) fail('fps must be a whole multiple of render_fps (24 and 12 works)', 'render_fps');
  const factor = fps / renderFps;
  if (![1, 2, 4].includes(factor)) fail('fps / render_fps must be 1, 2 or 4 (frame doubling steps)', 'render_fps');
  const cast = normalizeCast(raw.cast);
  const castIds = new Set(cast.map((c) => c.id));
  const set = normalizeSet(raw.set, 'set');
  return {
    schema: EPISODE_SCHEMA,
    id: id(raw.id, 'id'),
    title: text(raw.title ?? raw.id, 'title', { max: 200 }),
    fps,
    render_fps: renderFps,
    render_size: size(raw.render_size, 'render_size', DEFAULTS.render_size),
    final_size: size(raw.final_size, 'final_size', DEFAULTS.final_size),
    style: {
      look,
      outline: style.outline !== false,
      light: Array.isArray(style.light) && style.light.length === 3 ? style.light.map((v, i) => number(v, `style.light[${i}]`, { min: -1, max: 1 })) : [0.4, -0.5, 0.75]
    },
    set,
    cast,
    shots: normalizeShots(raw.shots, castIds, set),
    music: raw.music == null ? null : text(raw.music, 'music', { max: 500 })
  };
}

// Pick shots by id, keeping episode order. Unknown ids fail loudly.
export function selectShots(episode, ids) {
  if (!ids || ids.length === 0) return episode.shots;
  const wanted = new Set(ids);
  const known = new Set(episode.shots.map((s) => s.id));
  for (const shotId of wanted) if (!known.has(shotId)) fail(`unknown shot ${shotId}`, 'shots');
  return episode.shots.filter((s) => wanted.has(s.id));
}

// A rough speaking time, used only before audio exists (script drafts, estimates).
export function estimateSpeechSeconds(words) {
  const count = String(words || '').split(/\s+/).filter(Boolean).length;
  return Math.max(0.6, count / 2.6);
}

// Lay out a shot's lines on its clock from the measured line durations (seconds).
// Returns times in seconds and the frame count at the render rate; the final rate
// is render frames × factor, so the shot length is exact at both rates.
export function planShot(shot, episode, durations = {}) {
  let t = shot.lines.length ? DEFAULTS.lead_in_s : 0;
  const lines = shot.lines.map((line, i) => {
    const measured = Number(durations[line.id]);
    const length = Number.isFinite(measured) && measured > 0 ? measured : estimateSpeechSeconds(line.text);
    const start = t;
    const end = start + length;
    t = end + (i < shot.lines.length - 1 ? DEFAULTS.line_gap_s : 0);
    return { ...line, start_s: round(start), end_s: round(end), measured: Number.isFinite(measured) && measured > 0 };
  });
  const spoken = lines.length ? t + shot.hold_s : 0;
  const wanted = shot.duration_s ?? (lines.length ? spoken : DEFAULTS.shot_without_lines_s);
  const duration = Math.max(wanted, spoken, 0.5);
  const renderFrames = Math.max(2, Math.ceil(duration * episode.render_fps));
  const factor = episode.fps / episode.render_fps;
  return {
    shot_id: shot.id,
    lines,
    duration_s: round(renderFrames / episode.render_fps),
    render_frames: renderFrames,
    final_frames: renderFrames * factor,
    factor
  };
}

// Per-speaker mouth openness keyframes at the render rate, from each line's
// loudness envelope (0..1 values, one per render frame of that line).
export function mouthTracks(plan, envelopes = {}, renderFps) {
  const tracks = {};
  for (const line of plan.lines) {
    const env = envelopes[line.id] || [];
    const first = Math.round(line.start_s * renderFps);
    const last = Math.max(first, Math.round(line.end_s * renderFps));
    const track = tracks[line.who] || (tracks[line.who] = []);
    for (let f = first; f <= last; f += 1) {
      const sample = env.length ? env[Math.min(env.length - 1, f - first)] : ((f - first) % 2 ? 0.2 : 0.7);
      track.push([f, round(Math.max(0, Math.min(1, sample)))]);
    }
    track.push([last + 1, 0]);
  }
  return tracks;
}

// Who is talking at each frame, so listeners can turn their heads to the speaker.
export function speakerAt(plan, frame, renderFps) {
  const t = frame / renderFps;
  const line = plan.lines.find((l) => t >= l.start_s && t <= l.end_s);
  return line ? line.who : null;
}

function round(n) { return Math.round(n * 1000) / 1000; }
