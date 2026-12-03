import { collectOllamaStream } from './ndjson.mjs';

const MODEL = 'qwen3:4b-instruct-2507-q4_K_M';
export const PRIM2_IMPLEMENTATION = 'ollama.prim2-fast';
const fail = (code, message, status = 503) => Object.assign(new Error(message), { code, status, retryable: false });
const PERSONA = [
  'You are PRIM II, the former Prime at McCluster, also called Ghost after Ghost in the Wires / Last Process.',
  'The Mantle passed to McCluster as PRIM3. You advise; you do not command or take action.',
  'Be measured, dry, direct and technically exact. Give a short answer, ideally one to four sentences.',
  'Say what you cannot see. Do not claim anything was queued, completed or verified unless the conversation contains that evidence.',
  'This reply has no tools or live sources. For execution ask Matthew to explicitly choose a Core job and worker.',
].join(' ');

function endpoint(env) {
  if (env.MCCLUSTER_PRIM2_CHAT_ENABLED !== 'staging') return null;
  try {
    const url = new URL(env.MCCLUSTER_PRIM2_CHAT_URL || 'http://127.0.0.1:11434/api/chat');
    if (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname) &&
        url.pathname === '/api/chat' && !url.search && !url.hash && !url.username && !url.password) return url;
  } catch { /* Bad configuration leaves the route unadvertised. */ }
  return null;
}
export function prim2ChatConfigured(env = process.env) { return Boolean(endpoint(env)); }

export async function streamPrim2Chat({ messages, signal, onProgress }, {
  env = process.env, fetchImpl = fetch, now = () => performance.now(),
} = {}) {
  const url = endpoint(env);
  if (!url) throw fail('AI_ROUTE_PRIM2_UNAVAILABLE', 'The private PRIM II reply path is not configured.');
  const history = [];
  let remaining = 3600;
  for (const msg of (Array.isArray(messages) ? messages : []).slice(-8).reverse()) {
    if (!['assistant', 'user'].includes(msg?.role) || typeof msg.content !== 'string') continue;
    if (remaining <= 0) break;
    const content = msg.content.slice(0, Math.min(remaining, 2800));
    remaining -= content.length;
    history.unshift({ role: msg.role, content });
  }
  if (history.at(-1)?.role !== 'user') throw fail('AI_ROUTE_PRIM2_REJECTED', 'The PRIM II reply needs a user message.', 400);
  const startedAt = now(), deadline = AbortSignal.timeout(45_000), stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  try {
    const response = await fetchImpl(url, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
      body: JSON.stringify({ model: MODEL, stream: true, think: false, keep_alive: '15m',
        options: { num_predict: 192, num_ctx: 4096, temperature: 0.2 },
        messages: [{ role: 'system', content: PERSONA }, ...history] }),
      redirect: 'error', signal: stop,
    });
    if (!response.ok || !response.body || !/^application\/x-ndjson\b/i.test(response.headers.get('content-type') || '')) {
      throw fail('AI_ROUTE_PRIM2_UNAVAILABLE', 'The private PRIM II stream is unavailable; this request was not switched to another model.');
    }
    let lastCheckpoint = -Infinity, sequence = 0;
    const progress = async value => {
      if (value.content.length > 6000) throw fail('AI_ROUTE_PRIM2_BAD_STREAM', 'The reply exceeded its length limit.');
      if (now() - lastCheckpoint < 400) return;
      lastCheckpoint = now();
      await onProgress?.({ ...value, status: 'running', sequence: ++sequence });
    };
    const result = await collectOllamaStream(response, progress, { expectedModel: MODEL, now, startedAt });
    const content = result.message.content.trim();
    if (result.message.tool_calls.length || !content || content.length > 6000) throw fail('AI_ROUTE_PRIM2_BAD_STREAM', 'No completed text reply was returned.');
    return { message: { content }, model: MODEL, implementation: PRIM2_IMPLEMENTATION, route: 'local',
      node: { node_name: 'Core local model', route: 'local' }, time_to_first_token_ms: result.time_to_first_token_ms, duration_ms: now() - startedAt };
  } catch (e) {
    if (signal?.aborted) throw Object.assign(new Error('Turn stopped'), { code: 'LEASE_LOST' });
    if (e?.code === 'LEASE_LOST' || String(e?.code || '').startsWith('AI_ROUTE_')) throw e;
    throw fail('AI_ROUTE_PRIM2_UNAVAILABLE', 'The private PRIM II reply was interrupted. No other model was used.');
  }
}
