// End to end through the local R&D preview (scripts/staging/rnd-preview.mjs): the real Core tools over the real
// pending SQL in PGlite, called the way the Control Room module calls them. Needs a pinned PGlite; skipped otherwise.
//   PGLITE_MODULE_PATH=<pinned PGlite>/dist/index.js node --test scripts/test/rnd-preview.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

const enabled = Boolean(process.env.PGLITE_MODULE_PATH);
const ORG = 'a0000000-0000-4000-8000-000000000001';

test('R&D preview: owner access, member denial, create/edit persistence, status filters', { skip: !enabled && 'PGLITE_MODULE_PATH not set' }, async (t) => {
  const { startPreview } = await import('../staging/rnd-preview.mjs');
  const preview = await startPreview();
  t.after(() => preview.close());
  const call = async (as, name, args) => {
    const rpc = await (await fetch(`${preview.url}/v1/core/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-preview-as': as },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).json();
    const text = rpc.result.content[0].text;
    return rpc.result.isError ? { error: text, status: rpc.result.status } : JSON.parse(text);
  };

  const seeded = await call('owner', 'core.rnd.list', { org_id: ORG });
  assert.deepEqual(seeded.records.map((r) => r.id).sort(), ['blender-to-ltx-shot-workflow', 'laire-blender-landmark-fit', 'x5-face-voice-pilot']);
  assert.ok(seeded.records.every((r) => r.fixture === false), 'the documented records are not fixtures');

  const denied = await call('member', 'core.rnd.list', { org_id: ORG });
  assert.equal(denied.status, 403); assert.match(denied.error, /RND_OWNER_REQUIRED/);
  assert.equal((await call('member', 'core.rnd.upsert', { org_id: ORG, record: { id: 'x', title: 'x', hypothesis: 'x' } })).status, 403);

  const created = await call('owner', 'core.rnd.upsert', { org_id: ORG, record: { id: 'fixture-e2e', title: 'FIXTURE e2e', hypothesis: 'Records persist.', fixture: true } });
  assert.equal(created.created, true);
  const refused = await call('owner', 'core.rnd.upsert', { org_id: ORG, record: { id: 'fixture-e2e', result_status: 'failed', observed_result: 'Broke.' } });
  assert.equal(refused.status, 400, 'failed without evidence is refused');
  await call('owner', 'core.rnd.upsert', { org_id: ORG, record: { id: 'fixture-e2e', result_status: 'failed', observed_result: 'Broke.', evidence: [{ label: 'run', ref: 'test:fixture-e2e' }] } });
  const reread = (await call('owner', 'core.rnd.list', { org_id: ORG, q: 'FIXTURE e2e' })).records[0];
  assert.equal(reread.result_status, 'failed'); assert.equal(reread.release_status, 'not_released'); assert.equal(reread.hypothesis, 'Records persist.');

  const by = async (status) => (await call('owner', 'core.rnd.list', { org_id: ORG, result_status: status })).records.map((r) => r.id);
  assert.deepEqual(await by('failed'), ['fixture-e2e']);
  assert.deepEqual(await by('verified'), ['x5-face-voice-pilot']);
  assert.deepEqual(await by('pending'), ['blender-to-ltx-shot-workflow']);
  assert.deepEqual(await by('inconclusive'), ['laire-blender-landmark-fit']);
});
