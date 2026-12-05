import test from 'node:test';
import assert from 'node:assert/strict';
import { prim2ChatConfigured, streamPrim2Chat } from '../src/compute/prim2-chat.mjs';
import { normalizeOwnerRoute } from '../src/compute/owner-routing.mjs';

const env = { MCCLUSTER_PRIM2_CHAT_ENABLED: 'staging' };
const ask = { messages: [{ role: 'user', content: 'What is next?' }] };
const model = 'qwen3:4b-instruct-2507-q4_K_M';
const ndjson = (...rows) => new Response(rows.map(row => JSON.stringify(row)).join('\n') + '\n',
  { headers: { 'content-type': 'application/x-ndjson' } });

test('the fast route is explicit, staging opt-in, and accepts only the pinned loopback endpoint', async () => {
  assert.equal(prim2ChatConfigured({}), false);
  assert.equal(prim2ChatConfigured(env), true);
  for (const url of ['https://remote.invalid/api/chat', 'http://127.0.0.1/api/chat?override=1',
    'http://127.0.0.1/private/path', 'http://password@127.0.0.1/api/chat']) {
    assert.equal(prim2ChatConfigured({ ...env, MCCLUSTER_PRIM2_CHAT_URL: url }), false);
  }
  assert.deepEqual(normalizeOwnerRoute({ mode: 'prim2' }), { mode: 'prim2', implementation: 'ollama.prim2-fast' });
  assert.throws(() => normalizeOwnerRoute({ mode: 'prim2', node_id: 'not-allowed' }), { code: 'AI_ROUTE_INVALID' });
  await assert.rejects(streamPrim2Chat(ask, { env: {}, fetchImpl: () => assert.fail('disabled') }), { code: 'AI_ROUTE_PRIM2_UNAVAILABLE' });
});

test('bounded PRIM II stream publishes only answer deltas and returns the exact model', async () => {
  const progress = [], requests = [];
  let ticks = 0;
  const output = await streamPrim2Chat({ messages: [
    { role: 'system', content: 'Banned historic system message' }, { role: 'assistant', content: 'abcdefgh'.repeat(500) },
    { ...ask.messages[0], images: ['should-not-send'], tool_calls: [{ name: 'should-not-send' }] },
  ], onProgress: value => progress.push(value) }, {
    env, now: () => (ticks += 410), fetchImpl: async (url, options) => {
      assert.equal(String(url), 'http://127.0.0.1:11434/api/chat');
      assert.equal(options.redirect, 'error');
      assert.ok(!options.headers.authorization);
      const body = JSON.parse(options.body);
      requests.push(body);
      assert.equal(body.model, model);
      assert.equal(body.think, false);
      assert.equal(body.options.num_predict, 192);
      assert.match(body.messages[0].content, /PRIM II/);
      assert.ok(body.messages.slice(1).reduce((sum, msg) => sum + msg.content.length, 0) <= 3600);
      assert.deepEqual(body.messages.at(-1), ask.messages[0]);
      assert.ok(!JSON.stringify(body).includes('Banned historic'));
      return ndjson({ model, message: { thinking: 'hidden' }, done: false },
        { model, message: { content: 'First.' }, done: false },
        { model, message: { content: ' Second.' }, done: true });
    },
  });
  assert.equal(requests.length, 1);
  assert.equal(output.message.content, 'First. Second.');
  assert.equal(output.model, model);
  assert.ok(output.time_to_first_token_ms > 0);
  assert.deepEqual(progress.map(x => x.content), ['First.', 'First. Second.']);
});

test('mismatched model, incomplete streams and gateway errors never fall back', async () => {
  for (const [response, code] of [
    [ndjson({ model: 'wrong:8b', message: { content: 'wrong' }, done: true }), 'AI_ROUTE_MODEL_MISMATCH'],
    [ndjson({ model, message: { content: 'partial' }, done: false }), 'AI_ROUTE_PRIM2_UNAVAILABLE'],
    [new Response('down', { status: 503 }), 'AI_ROUTE_PRIM2_UNAVAILABLE'],
  ]) {
    let calls = 0;
    await assert.rejects(streamPrim2Chat(ask, { env, fetchImpl: async () => { calls++; return response; } }), { code });
    assert.equal(calls, 1);
  }
});
