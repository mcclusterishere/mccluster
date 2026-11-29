import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dryRun, redact, DryRunError, MAX_CONVERSATIONS, ADAPTER_VERSION } from '../src/context/claude-export-adapter.mjs';

const ORG = '00000000-0000-4000-8000-00000000000a';
// Credentials-shaped samples are assembled only in memory; tracked JSON/JSONL holds a visible marker.
const syntheticAnthropicKey = ['sk', 'ant', 'api03', '0'.repeat(48)].join('-');
const rawFx = (name) => readFileSync(new URL(`./fixtures/claude-export/${name}`, import.meta.url), 'utf8');
const fx = (name) => rawFx(name).replaceAll('{{SYNTHETIC_ANTHROPIC_KEY}}', syntheticAnthropicKey);
const exportInput = () => ({ conversationsText: fx('conversations.json'), projectsText: fx('projects.json') });
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

test('a project selection returns only that project, as context-ingest envelopes', () => {
  const r = dryRun(exportInput(), { orgId: ORG, project: 'Synthetic backend project', sourceFile: '/home/x/conversations.json' });
  assert.equal(r.mode, 'dry_run');
  assert.deepEqual(r.envelopes.map((e) => e.external_conversation_id), ['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002']);
  for (const e of r.envelopes) {
    for (const k of ['org_id', 'provider', 'external_conversation_id', 'idempotency_key', 'messages']) assert.ok(e[k], `envelope has ${k}`);
    assert.equal(e.org_id, ORG);
    assert.equal(e.provider, 'claude');
    assert.equal(e.adapter_version, ADAPTER_VERSION);
    assert.ok(e.messages.length <= 5000);
    for (const m of e.messages) assert.ok(m.role && typeof m.content === 'string' && m.content.length);
    assert.equal(e.metadata.provenance.source_file, 'conversations.json', 'only the file name, never the local path');
    assert.equal(e.metadata.provenance.dry_run, true);
  }
});

test('the JSONL fixture path selects by id and produces the same envelopes as the export', () => {
  const ids = ['c0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002'];
  const a = dryRun({ jsonlText: fx('sample.jsonl') }, { orgId: ORG, conversationIds: ids });
  const b = dryRun(exportInput(), { orgId: ORG, conversationIds: ids });
  assert.deepEqual(a.envelopes.map((e) => e.messages), b.envelopes.map((e) => e.messages));
  assert.deepEqual(a.envelopes.map((e) => e.idempotency_key), b.envelopes.map((e) => e.idempotency_key));
});

test('there is no full-account mode: a selector is required and the selection is capped', () => {
  assert.equal(code(() => dryRun(exportInput(), { orgId: ORG })), 'selection_required');
  const many = Array.from({ length: MAX_CONVERSATIONS + 1 }, (_, i) => ({ uuid: `c-${i}`, chat_messages: [{ sender: 'human', text: `hi ${i}` }] }));
  assert.equal(code(() => dryRun({ conversationsText: JSON.stringify(many) }, { orgId: ORG, conversationIds: many.map((c) => c.uuid) })), 'selection_too_large');
  assert.equal(code(() => dryRun(exportInput(), { orgId: ORG, project: 'x', conversationIds: ['y'] })), 'selection_ambiguous');
  assert.equal(code(() => dryRun(exportInput(), { orgId: ORG, project: 'No such project' })), 'project_not_found');
  assert.equal(code(() => dryRun(exportInput(), { orgId: ORG, conversationIds: ['c0000000-0000-4000-8000-0000000000ee'] })), 'conversation_not_found');
  const cli = spawnSync(process.execPath, ['src/claude-export-dry-run.mjs', '--org', ORG, '--conversations', 'test/fixtures/claude-export/conversations.json', '--all'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /not_offered/);
});

test('secrets and identifiers are redacted, media and private blocks are dropped, and the report says so', () => {
  const r = dryRun(exportInput(), { orgId: ORG, project: 'Synthetic backend project' });
  const all = JSON.stringify(r.envelopes);
  for (const leaked of ['fixture.person@example.com', 'sk-ant-api03', 'hunter2fixture', '4242 4242 4242 4242', '203-555-0147',
    'abcdefghijklmnopqrstuvwxyz012345', 'PRIVATE ATTACHMENT TEXT', 'private reasoning', 'photo.jpg', 'private.pdf', 'screenshot.png']) {
    assert.ok(!all.includes(leaked), `envelope must not contain ${leaked}`);
  }
  assert.deepEqual(r.totals.redactions, { anthropic_key: 1, email: 1, phone: 1, bearer_token: 1, secret_assignment: 1, card_number: 1 });
  assert.equal(r.totals.dropped.attachments, 1);
  assert.equal(r.totals.dropped.files, 2);
  assert.equal(r.totals.dropped.thinking_blocks, 1);
  assert.equal(r.totals.dropped.tool_blocks, 1);
  assert.equal(r.totals.dropped.empty_messages, 1);
  assert.equal(r.totals.collapsed_duplicate_messages, 1, 'the repeated "ok" collapses under context-ingest\'s message key');
  for (const entry of r.conversations.flatMap((c) => c.redaction_log)) assert.deepEqual(Object.keys(entry).sort(), ['kind', 'length', 'offset', 'ordinal']);
});

test('redaction keeps ordinary numbers and dates, and only takes Luhn-valid card numbers', () => {
  assert.equal(redact('Meeting 2026-11-29 at 14:00, order 12345, room 404').redactions.length, 0);
  assert.equal(redact('card 4111 1111 1111 1112').redactions.length, 0);
  assert.equal(redact('card 4111 1111 1111 1111').redactions[0].kind, 'card_number');
  assert.equal(redact('postgres://admin:s3cret@db.example:5432/x').redactions[0].kind, 'url_credentials');
});

test('failures are explicit and nothing partial is returned', () => {
  assert.equal(code(() => dryRun({ conversationsText: '{nope' }, { orgId: ORG, conversationIds: ['a'] })), 'invalid_json');
  assert.equal(code(() => dryRun({ jsonlText: '{"uuid":"a","chat_messages":[]}\nnot json' }, { orgId: ORG, conversationIds: ['a'] })), 'invalid_jsonl');
  assert.equal(code(() => dryRun({ conversationsText: '[{"uuid":"a"}]' }, { orgId: ORG, conversationIds: ['a'] })), 'messages_missing');
  assert.equal(code(() => dryRun(exportInput(), { orgId: 'not-an-org', conversationIds: ['c0000000-0000-4000-8000-000000000002'] })), 'org_required');
  const huge = [{ uuid: 'big', chat_messages: Array.from({ length: 5001 }, () => ({ sender: 'human', text: 'x' })) }];
  assert.equal(code(() => dryRun({ conversationsText: JSON.stringify(huge) }, { orgId: ORG, conversationIds: ['big'] })), 'too_many_messages');
  assert.ok(new DryRunError('x', 'y') instanceof Error);
});

test('the adapter and its CLI hold no network, database or send path', () => {
  for (const file of ['../src/context/claude-export-adapter.mjs', '../src/claude-export-dry-run.mjs']) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /\bfetch\(|supabase\.mjs|SUPABASE_|postgres|http\.request|https\.request/);
  }
});

test('tracked export fixtures use markers while generated samples still exercise credential redaction', () => {
  const keyPattern = /\bsk-ant-[A-Za-z0-9_-]{20,}/;
  for (const name of ['conversations.json', 'sample.jsonl']) {
    assert.ok(rawFx(name).includes('{{SYNTHETIC_ANTHROPIC_KEY}}'));
    assert.doesNotMatch(rawFx(name), keyPattern);
    assert.match(fx(name), keyPattern);
  }
  const result = redact(syntheticAnthropicKey);
  assert.equal(result.text, '[REDACTED:anthropic_key]');
  assert.equal(result.redactions[0].kind, 'anthropic_key');
});

