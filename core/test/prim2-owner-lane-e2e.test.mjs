import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { startOwnerWorkspaceRuntime, fixtureUntil } from './helpers/owner-workspace-runtime.mjs';

const modulePath = process.env.PGLITE_MODULE_PATH;
const json = (value) => JSON.stringify(value);
function payload(reply) {
  assert.equal(reply.status, 200, json(reply.body));
  const result = reply.body.result;
  assert.ok(result && !result.isError, json(reply.body));
  let item = JSON.parse(result.content[0].text);
  while (item?.result && typeof item.result === 'object') item = item.result;
  return item;
}

test('owner Fast chat persists partial tokens and the final result; no worker job or model fallback', {
  timeout: 60000, skip: !modulePath || !fs.existsSync(modulePath) ? 'Requires pinned local PGlite/pgcrypto.' : false,
}, async () => {
  const requests = [];
  let release;
  const latch = new Promise(resolve => { release = resolve; });
  const ollama = http.createServer(async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    if (req.url !== '/api/chat' || req.method !== 'POST') { res.writeHead(404).end(); return; }
    requests.push({ data: JSON.parse(text), authorization: req.headers.authorization });
    res.writeHead(200, { 'content-type': 'application/x-ndjson' }).write(json({ model: 'qwen3:4b-instruct-2507-q4_K_M', message: { content: 'First fixture token.' }, done: false }) + '\n');
    await latch;
    res.end(json({ model: 'qwen3:4b-instruct-2507-q4_K_M', message: { content: ' Final fixture sentence.' }, done: true }) + '\n');
  }).listen(0, '127.0.0.1');
  await once(ollama, 'listening');
  process.env.MCCLUSTER_PRIM2_CHAT_ENABLED = 'staging';
  process.env.MCCLUSTER_PRIM2_CHAT_URL = 'http://127.0.0.1:' + ollama.address().port + '/api/chat';
  let runtime;
  try {
    runtime = await startOwnerWorkspaceRuntime({ modulePath, workers: 0 });
    const { db, ORG, OWNER } = runtime;
    const { claimNext, completeJob } = await import('../src/supabase.mjs');
    const { residentAiTurnWith } = await import('../src/executors/resident-ai-turn.mjs');
    const { buildCompletionEvidence } = await import('../src/completion-evidence.mjs');
    const threadId = randomUUID(), turnId = randomUUID();
    await db.query("insert into ops_ai_threads(id,org_id,created_by,title) values($1,$2,$3,'Fixture thread')", [threadId, ORG, OWNER]);
    const args = { org_id: ORG, thread_id: threadId, message_id: turnId,
      content: 'Give a brief answer', route: { mode: 'prim2', implementation: 'ollama.prim2-fast' } };
    assert.equal((await runtime.mcp('core.ai.turn.submit', args, 'member')).status, 403);
    assert.equal(payload(await runtime.mcp('core.ai.turn.submit', args)).turn_id, turnId);
    assert.equal(requests.length, 0, 'durable acknowledgment does not wait for or run inference');
    const job = await claimNext(['resident_ai_turn']);
    assert.equal(job.id, turnId);
    const startedAt = new Date().toISOString();
    const running = residentAiTurnWith(job);
    // Attach a handler while the separate polling loop waits.
    running.catch(() => null);
    const get = async () => payload(await runtime.mcp('core.ai.turn.get', { org_id: ORG, turn_id: turnId }));
    const streamed = await fixtureUntil(async () => {
      const value = await get();
      return value.progress?.content === 'First fixture token.' && value;
    });
    assert.equal(streamed.turn.status, 'running');
    assert.equal(streamed.assistant_message, null);
    release();
    const result = await running;
    await completeJob(job, buildCompletionEvidence(job, result, { startedAt, completedAt: new Date().toISOString() }));
    const saved = await get();
    assert.equal(saved.turn.status, 'done');
    assert.equal(saved.assistant_message.content, 'First fixture token. Final fixture sentence.');
    assert.equal(saved.assistant_message.metadata.requested_route.mode, 'prim2');
    assert.equal(saved.assistant_message.compute_task_id, null);
    assert.equal(Number((await db.query('select count(*) as n from ops_compute_tasks')).rows[0].n), 0);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].authorization, undefined);
    assert.equal(requests[0].data.tools, undefined);
  } finally {
    release();
    await runtime?.close();
    ollama.closeAllConnections();
    await new Promise(resolve => ollama.close(resolve));
  }
});
