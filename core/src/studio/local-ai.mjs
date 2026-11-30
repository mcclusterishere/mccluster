// The studio's two uses of McCluster's own local models, both through the
// node's Ollama adapter on this machine (loopback only):
//   - writeEpisode: a premise becomes an episode script (qwen3 text model)
//   - checkShot: a few frames of a rendered shot are looked at by the vision
//     model, which flags anything obviously broken before a human watches.

import { readFileSync } from 'node:fs';
import { EPISODE_SCHEMA, EpisodeError, normalizeEpisode } from './episode.mjs';

const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

export function assertLoopback(url) {
  const clean = String(url || '').replace(/\/+$/, '');
  if (!LOOPBACK.test(clean)) throw new Error(`local AI must be on this machine (http://127.0.0.1:<port>), got ${url}`);
  return clean;
}

export async function adapterChat({ url, implementation, input, timeoutMs = 600000, signal }) {
  const base = assertLoopback(url);
  const response = await fetch(`${base}/execute`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ capability: 'ai.chat', implementation, input }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`local AI ${implementation}: ${data?.error || `HTTP ${response.status}`}`);
  return data;
}

function parseJson(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(s); } catch { /* fall through */ }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(s.slice(a, b + 1));
  throw new Error('model reply was not JSON');
}

// The shape we ask the model for. Small on purpose: an 8B model writes this
// reliably; the episode normalizer fills every default.
export const SCRIPT_SCHEMA = {
  type: 'object',
  required: ['id', 'title', 'cast', 'shots'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    set: { type: 'object', properties: { preset: { type: 'string', enum: ['room', 'street', 'stage', 'void'] } } },
    cast: {
      type: 'array',
      items: { type: 'object', required: ['id', 'name'], properties: { id: { type: 'string' }, name: { type: 'string' }, voice: { type: 'string' } } }
    },
    shots: {
      type: 'array',
      items: {
        type: 'object',
        required: ['camera', 'lines'],
        properties: {
          scene: { type: 'string' },
          camera: { type: 'string' },
          move: { type: 'string', enum: ['static', 'push_in', 'pull_out', 'pan_left', 'pan_right', 'orbit'] },
          action: { type: 'string' },
          lines: { type: 'array', items: { type: 'object', required: ['who', 'text'], properties: { who: { type: 'string' }, text: { type: 'string' } } } }
        }
      }
    }
  }
};

export function scriptPrompt(premise, { minutes = 1, castSize = 2 } = {}) {
  return [
    'Write a short animated episode as JSON only, no commentary.',
    `Premise: ${premise}`,
    `Length: about ${minutes} minute(s) of dialogue. Cast: ${castSize} original characters (never real people).`,
    'Rules:',
    '- id: lowercase letters, digits and dashes. Cast ids the same way, short (like "ava").',
    '- Each shot has a camera: "wide", "medium", "low", "top", "close:<cast id>" or "over:<cast id>><cast id>".',
    '- Start with a wide shot, use close and over shots for back-and-forth, end on a wide or medium shot.',
    '- 1 to 3 lines per shot, each line under 25 words, spoken by a cast member in that shot.',
    '- set.preset is one of room, street, stage, void.',
    '- voices (optional): af_heart, af_bella, af_nicole, bf_emma (female) or am_michael, am_fenrir, am_puck, bm_george (male).'
  ].join('\n');
}

// Premise in, normalized episode out. One retry with the validation error.
export async function writeEpisode(premise, { url, implementation = 'qwen3.8b.local', minutes = 1, castSize = 2, chat = adapterChat, signal } = {}) {
  let prompt = scriptPrompt(premise, { minutes, castSize });
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await chat({ url, implementation, signal, input: { prompt, json: true, schema: SCRIPT_SCHEMA, temperature: 0.8, num_predict: 4096 } });
    try {
      const raw = parseJson(result.content);
      raw.schema = EPISODE_SCHEMA;
      if (typeof raw.id === 'string') raw.id = raw.id.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'episode';
      return { episode: normalizeEpisode(raw), model: result.model || implementation, attempts: attempt + 1 };
    } catch (error) {
      lastError = error;
      const where = error instanceof EpisodeError && error.path ? ` at ${error.path}` : '';
      prompt = `${scriptPrompt(premise, { minutes, castSize })}\n\nYour last answer was rejected: ${error.message}${where}. Answer again with corrected JSON only.`;
    }
  }
  throw new Error(`the local model could not write a valid episode: ${lastError?.message}`);
}

export const CHECK_SCHEMA = {
  type: 'object',
  required: ['ok', 'issues'],
  properties: { ok: { type: 'boolean' }, issues: { type: 'array', items: { type: 'string' } } }
};

export function checkPrompt(shot, castNames) {
  const who = shot.cast.map((id) => castNames.get(id) || id).join(', ');
  return [
    'These are frames from one shot of a simple cartoon made of rounded shapes.',
    `Expected: ${shot.cast.length} character(s) (${who}) in a ${shot.set.preset} set, camera "${shot.camera.kind}".`,
    'Reply with JSON {"ok": true|false, "issues": [short strings]}.',
    'Flag only real problems: an expected character missing or cut off, an empty or black frame,',
    'the camera inside an object, a character floating or sunk in the floor, or broken colours.',
    'Do not flag the simple art style.'
  ].join(' ');
}

// frames: paths to small JPEGs (640 px wide, see tools.grabFrameArgs).
export async function checkShot(shot, frames, { url, implementation = 'qwen3-vl.8b.local', castNames = new Map(), chat = adapterChat, signal } = {}) {
  const images = frames.slice(0, 4).map((f) => readFileSync(f).toString('base64'));
  const result = await chat({
    url, implementation, signal,
    input: { messages: [{ role: 'user', content: checkPrompt(shot, castNames), images }], json: true, schema: CHECK_SCHEMA, temperature: 0, num_predict: 400 }
  });
  const parsed = parseJson(result.content);
  const issues = Array.isArray(parsed.issues) ? parsed.issues.map(String).filter(Boolean).slice(0, 8) : [];
  return { shot_id: shot.id, ok: parsed.ok === true && issues.length === 0, issues, model: result.model || implementation };
}
