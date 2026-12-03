// Week 4: AI accent shots. A shot can ask a local ComfyUI (on this machine,
// or on the Mac when it runs the render) for one still image, which the
// pipeline then animates like any still. The workflow is a ComfyUI "API
// format" export saved next to the episode; text values "{{prompt}}",
// "{{negative}}" and "{{seed}}" are filled in. Nothing leaves the machine.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertLoopback } from './local-ai.mjs';

export function fillWorkflow(workflow, { prompt, negative = '', seed = 1 }) {
  const walk = (value) => {
    if (typeof value === 'string') {
      if (value === '{{seed}}') return seed;
      return value.replaceAll('{{prompt}}', prompt).replaceAll('{{negative}}', negative);
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
    return value;
  };
  const filled = walk(workflow);
  if (!JSON.stringify(workflow).includes('{{prompt}}')) throw new Error('workflow has no "{{prompt}}" placeholder to fill');
  return filled;
}

// Pull the first image out of a /history entry.
export function firstImage(historyEntry) {
  for (const output of Object.values(historyEntry?.outputs || {})) {
    const image = output?.images?.[0];
    if (image?.filename) return image;
  }
  return null;
}

export async function accentStill(accent, { dir, url, log = () => {}, signal, pollMs = 2000, timeoutMs = 30 * 60000, fetchImpl = fetch } = {}) {
  const base = assertLoopback(url);
  const workflow = JSON.parse(readFileSync(accent.workflow, 'utf8'));
  const key = createHash('sha256').update(JSON.stringify({ workflow, prompt: accent.prompt, negative: accent.negative, seed: accent.seed })).digest('hex').slice(0, 16);
  const out = join(dir, `accent-${key}.png`);
  if (existsSync(out)) return out;
  const prompt = fillWorkflow(workflow, accent);
  const queued = await fetchImpl(`${base}/prompt`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, client_id: 'mccluster-studio' }), signal
  });
  const q = await queued.json().catch(() => null);
  if (!queued.ok || !q?.prompt_id) throw new Error(`ComfyUI refused the workflow: ${JSON.stringify(q?.error || q?.node_errors || queued.status).slice(0, 300)}`);
  log({ event: 'accent_queued', prompt_id: q.prompt_id });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error('cancelled');
    const h = await fetchImpl(`${base}/history/${encodeURIComponent(q.prompt_id)}`, { signal });
    const history = await h.json().catch(() => ({}));
    const entry = history[q.prompt_id];
    if (entry?.status?.status_str === 'error') throw new Error('ComfyUI failed on this workflow');
    const image = firstImage(entry);
    if (image) {
      const params = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder || '', type: image.type || 'output' });
      const res = await fetchImpl(`${base}/view?${params}`, { signal });
      if (!res.ok) throw new Error(`ComfyUI image download failed: HTTP ${res.status}`);
      writeFileSync(out, Buffer.from(await res.arrayBuffer()));
      log({ event: 'accent_done', file: out });
      return out;
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error('ComfyUI did not finish in time');
}
