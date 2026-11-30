// McCluster Studio executor: lets this machine take `video.generate` tasks
// from the McCluster network as a compute node, the same way the Ollama
// adapter takes `ai.chat`. The node agent calls it on loopback only:
//
//   GET  /health   process is up
//   GET  /ready    200 only when Blender and FFmpeg are found
//   POST /execute  { capability: 'video.generate', implementation: 'studio.episode.local',
//                    input: { prompt, episode?, shots?, minutes? } }
//
// With an `episode` (mccluster-studio-episode/1) it renders that; with only a
// `prompt` it first drafts an episode with the local model. One render at a
// time; a second request while busy gets 429. Episode files (stills, accent
// workflows, music) must sit inside the studio assets folder.

import http from 'node:http';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, resolveTools } from '../studio/tools.mjs';
import { prepareContext, renderEpisode } from '../studio/pipeline.mjs';
import { writeEpisode } from '../studio/local-ai.mjs';

export const STUDIO_IMPLEMENTATION = 'studio.episode.local';
const HOST = '127.0.0.1';
const MAX_BODY = 2 * 1024 * 1024;

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolvePromise, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('request body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('body is not JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// Keep the result small (the node agent caps results at 1.5 MB): paths and
// a per-shot summary, never the video bytes.
export function summarize(manifest, extra = {}) {
  return {
    complete: manifest.complete,
    video_path: manifest.output?.video || null,
    captions_path: manifest.output?.srt || null,
    duration_seconds: manifest.output?.duration_s ?? null,
    episode: manifest.episode,
    machine: manifest.machine.name,
    wall_seconds: manifest.wall_s,
    shots: manifest.shots.map((s) => ({ id: s.id, cached: s.cached, engine: s.engine, smooth: s.smooth, sharpen: s.sharpen, encoder: s.encoder, voices: s.voice_engines })),
    ...extra
  };
}

export function createStudioExecutor({ config = loadConfig(), render = renderEpisode, write = writeEpisode, prepare = prepareContext } = {}) {
  let busy = null;
  const assetRoot = config.assets_dir || join(config.work_dir || process.cwd(), 'assets');

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const route = `${req.method} ${url.pathname}`;
      if (route === 'GET /health') return send(res, 200, { ok: true, busy: Boolean(busy), implementation: STUDIO_IMPLEMENTATION });
      if (route === 'GET /ready') {
        const tools = resolveTools(config);
        const missing = ['blender', 'ffmpeg'].filter((t) => !tools[t]);
        return send(res, missing.length ? 503 : 200, { ready: !missing.length, missing, busy: Boolean(busy) });
      }
      if (route !== 'POST /execute') return send(res, 404, { error: 'not found' });

      const body = await readJson(req);
      if (body.capability !== 'video.generate' || body.implementation !== STUDIO_IMPLEMENTATION) {
        return send(res, 400, { error: `this executor runs video.generate/${STUDIO_IMPLEMENTATION} only`, code: 'STUDIO_WRONG_IMPLEMENTATION' });
      }
      if (busy) return send(res, 429, { error: 'a render is already running on this machine', code: 'STUDIO_BUSY', busy: true });
      const input = body.input || {};
      if (!input.episode && !String(input.prompt || '').trim()) return send(res, 400, { error: 'input needs an episode or a prompt', code: 'STUDIO_INPUT_REQUIRED' });

      const controller = new AbortController();
      res.once('close', () => { if (!res.writableEnded) controller.abort(); });
      busy = (async () => {
        let episode = input.episode;
        let drafted = null;
        if (!episode) {
          const out = await write(String(input.prompt), {
            url: config.adapter_url, implementation: config.chat_implementation,
            minutes: Math.min(10, Math.max(0.5, Number(input.minutes || input.duration_seconds / 60 || 1))), signal: controller.signal
          });
          episode = out.episode;
          drafted = { model: out.model, attempts: out.attempts };
        }
        const ctx = await prepare({ config });
        const manifest = await render(episode, {
          ctx, assetRoot, episodeDir: assetRoot, shots: Array.isArray(input.shots) ? input.shots : null, signal: controller.signal, sink: () => {}
        });
        return summarize(manifest, drafted ? { drafted_from_prompt: drafted } : {});
      })();
      try {
        const result = await busy;
        return send(res, 200, result);
      } finally {
        busy = null;
      }
    } catch (error) {
      return send(res, Number(error?.status || (error?.name === 'EpisodeError' ? 400 : 500)), { error: String(error?.message || error), code: error?.code || null, detail: error?.detail || null, path: error?.path || null });
    }
  });
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const port = Number(process.env.MCCLUSTER_STUDIO_EXECUTOR_PORT ?? 4792);
  const server = createStudioExecutor();
  server.listen(port, HOST, () => {
    // The ready event stays the first stdout line; tests read it to find the port.
    console.log(JSON.stringify({ event: 'studio_executor_ready', host: HOST, port: server.address().port, implementation: STUDIO_IMPLEMENTATION }));
  });
}
