// core.rnd.* — owner-only R&D records. The database proof (owner checks, rules, filters) is
// scripts/ai-context-rnd-records-sql-check.mjs; this covers the Core side: the owner fast refusal, argument
// validation, the exact RPC calls, the not-applied state and error translation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = await mkdtemp(path.join(tmpdir(), 'rnd-'));
process.env.SUPABASE_URL ||= 'https://db.test';
process.env.SUPABASE_SECRET_KEY ||= 'test-secret-key';
process.env.MCCLUSTER_DEPLOY_MANIFEST = path.join(dir, '.mccluster-deploy.json');
process.env.MCCLUSTER_CATALOG_PATH = path.join(dir, 'catalog.json');
await writeFile(process.env.MCCLUSTER_DEPLOY_MANIFEST, JSON.stringify({ commit_sha: 'a'.repeat(40) }));
await writeFile(process.env.MCCLUSTER_CATALOG_PATH, JSON.stringify({ catalogVersion: 'test', capabilities: [], bindings: [] }));

const { CONTROL_TOOLS, callControlTool } = await import('../src/tools/control.mjs');
const ORG = 'a0000000-0000-4000-8000-000000000001';
const OWNER = { kind: 'owner', user_id: 'D0000000-0000-4000-8000-000000000001' };

function stubFetch(t, responder) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    const { status = 200, body } = responder(String(url), init);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

test('the R&D tools are registered with Control', () => {
  const names = CONTROL_TOOLS.map((tool) => tool.name);
  assert.ok(names.includes('core.rnd.list'));
  assert.ok(names.includes('core.rnd.upsert'));
});

test('anyone but the authenticated owner is refused before the database is asked', async (t) => {
  const calls = stubFetch(t, () => ({ body: {} }));
  for (const actor of [undefined, { kind: 'agent', user_id: OWNER.user_id }, { kind: 'member', user_id: OWNER.user_id }, { kind: 'owner', user_id: 'nope' }]) {
    await assert.rejects(callControlTool('core.rnd.list', { org_id: ORG }, { actor }), (error) => error.status === 403 && error.code === 'RND_OWNER_REQUIRED');
  }
  assert.equal(calls.length, 0);
});

test('list sends the filter and the owner provenance', async (t) => {
  const calls = stubFetch(t, () => ({ body: { schema: 'mccluster-rnd-list/1', total: 1, records: [{ id: 'x5-face-voice-pilot' }], result_counts: { verified: 1 } } }));
  const result = await callControlTool('core.rnd.list', { org_id: ORG, result_status: 'verified', q: '  x5 ' }, { actor: OWNER });
  assert.equal(result.total, 1);
  assert.match(calls[0].url, /rpc\/ops_rnd_record_list$/);
  assert.deepEqual(calls[0].body.p_filter, { result_status: 'verified', q: 'x5' });
  assert.equal(calls[0].body.p_provenance.actor_id, OWNER.user_id.toLowerCase());
  assert.equal(calls[0].body.p_provenance.actor_kind, 'owner');
});

test('upsert validates statuses and unknown fields locally, clears empty strings', async (t) => {
  const calls = stubFetch(t, () => ({ body: { schema: 'mccluster-rnd-record/1', created: true, record: { id: 'demo' } } }));
  await assert.rejects(callControlTool('core.rnd.upsert', { org_id: ORG, record: { id: 'demo', result_status: 'shipped' } }, { actor: OWNER }), /result_status must be one of/);
  await assert.rejects(callControlTool('core.rnd.upsert', { org_id: ORG, record: { id: 'demo', photo: 'x' } }, { actor: OWNER }), /unknown field/);
  await assert.rejects(callControlTool('core.rnd.list', { org_id: ORG, release_status: 'shipped' }, { actor: OWNER }), /release_status must be one of/);
  await callControlTool('core.rnd.upsert', { org_id: ORG, record: { id: 'demo', title: 'Demo', decision: '  ' } }, { actor: OWNER });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.p_record, { id: 'demo', title: 'Demo', decision: null });
});

test('not applied is a known 503, never an empty list', async (t) => {
  stubFetch(t, () => ({ status: 404, body: { code: 'PGRST202', message: 'Could not find the function public.ops_rnd_record_list' } }));
  await assert.rejects(callControlTool('core.rnd.list', { org_id: ORG }, { actor: OWNER }), (error) => error.status === 503 && error.code === 'RND_NOT_APPLIED');
});

test('a database owner refusal comes back as 403', async (t) => {
  stubFetch(t, () => ({ status: 403, body: { code: '42501', message: 'provenance.actor_id is not an owner of this organization' } }));
  await assert.rejects(callControlTool('core.rnd.list', { org_id: ORG }, { actor: OWNER }), (error) => error.status === 403 && error.code === 'RND_OWNER_REQUIRED');
});
