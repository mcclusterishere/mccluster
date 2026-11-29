#!/usr/bin/env node
/* Disposable-PostgreSQL proof that the Claude dry-run envelopes behave under the real ai_context constraints.
 *
 * It builds ai_context's ingest tables from supabase/replay_migrations/20260906011339_ai_context_private_memory_v2.sql
 * (vector columns become real[] because pgvector is not installed here; nothing else changes), then replays each
 * envelope through a SQL mirror of supabase/functions/context-ingest/index.ts: the same membership check, receipt
 * lookup, upserts, conflict targets and hashes, in one transaction. A drift check fails if the function's
 * statements change. Synthetic fixture only; never point PGHOST at Supabase.
 *
 *   PGHOST=... PGPORT=... PGUSER=... node scripts/db/test-claude-export-replay.mjs */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dryRun } from '../../core/src/context/claude-export-adapter.mjs';

if (/supabase/i.test(process.env.PGHOST || '')) { console.error('refusing to run against Supabase'); process.exit(2); }
const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const sha = (v) => createHash('sha256').update(v).digest('hex');
const db = `claude_replay_${process.pid}`;

function psql(sql, database = db) {
  const r = spawnSync('psql', ['-qAt', '-v', 'ON_ERROR_STOP=1', '-d', database], { input: sql, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const must = (sql) => { const r = psql(sql); if (!r.ok) throw new Error(r.err); return r.out; };
let failures = 0;
function check(name, condition, detail = '') {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
  if (!condition) failures += 1;
}

// --- drift guard: the mirror below copies these statements from the Edge Function
const fn = read('supabase/functions/context-ingest/index.ts');
for (const needle of [
  'from public.org_members',
  'from ai_context.ingestion_receipts',
  'on conflict (org_id, provider, account_label)',
  'on conflict (source_id, external_conversation_id)',
  'on conflict (conversation_id, content_hash, role) do nothing',
  "sha256(JSON.stringify(body))",
  "body.messages.map((m) => `${m.role}\\n${m.content}`).join('\\n---\\n')",
  'sha256(`${message.role}\\n${message.content}`)',
  "pgmq.send('ai-context-enrich'",
]) check(`context-ingest still contains: ${needle}`, fn.includes(needle));

// --- schema
const replay = read('supabase/replay_migrations/20260906011339_ai_context_private_memory_v2.sql');
const tables = ['sources', 'conversations', 'messages', 'ingestion_receipts'].map((t) => {
  const m = replay.match(new RegExp(`create table if not exists ai_context\\.${t} \\([\\s\\S]*?\\n\\);`));
  if (!m) throw new Error(`replay migration has no ai_context.${t}`);
  return m[0].replace(/public\.vector\(384\)/g, 'real[]');
}).join('\n');
const stub = `
create schema ai_context;
create table public.orgs (id uuid primary key);
create table public.org_members (org_id uuid, profile_id uuid, role text, primary key (org_id, profile_id));
create table public.enrich_queue (id bigint generated always as identity, msg jsonb);
${tables}`;

const created = psql(`create database ${db}`, 'postgres');
if (!created.ok) { console.error(created.err); process.exit(1); }
try {
  must(stub);
  const ORG_A = '00000000-0000-4000-8000-00000000000a';
  const ORG_B = '00000000-0000-4000-8000-00000000000b';
  const ALICE = '00000000-0000-4000-8000-0000000000a1'; // member of A only
  const BOB = '00000000-0000-4000-8000-0000000000b1';   // member of B only
  must(`insert into public.orgs values ('${ORG_A}'),('${ORG_B}');
        insert into public.org_members values ('${ORG_A}','${ALICE}','owner'),('${ORG_B}','${BOB}','owner');`);

  const q = (v) => (v === undefined || v === null ? 'null' : `$q$${String(v).replace(/\$q\$/g, '')}$q$`);
  function ingest(body, caller) {
    // the exact checks and statements of context-ingest/index.ts, in one transaction
    const payloadHash = sha(JSON.stringify(body));
    const conversationHash = sha(body.messages.map((m) => `${m.role}\n${m.content}`).join('\n---\n'));
    const messageInserts = body.messages.map((m, i) => `
      insert into ai_context.messages (org_id, conversation_id, external_message_id, ordinal, role, model, content, content_hash, occurred_at, metadata)
      values (${q(body.org_id)}::uuid, v_conv, ${q(m.id)}, ${m.ordinal ?? i}, ${q(m.role)}, ${q(m.model)}, ${q(m.content)}, ${q(sha(`${m.role}\n${m.content}`))},
              ${q(m.occurred_at)}::timestamptz, ${q(JSON.stringify(m.metadata ?? {}))}::jsonb)
      on conflict (conversation_id, content_hash, role) do nothing;
      get diagnostics v_n = row_count; v_inserted := v_inserted + v_n;`).join('\n');
    const sql = `
do $ingest$
declare v_source uuid; v_conv uuid; v_inserted int := 0; v_n int; v_prior record;
begin
  if not exists (select 1 from public.org_members where org_id = ${q(body.org_id)}::uuid and profile_id = ${q(caller)}::uuid) then
    raise notice 'RESULT:{"status":403}'; return;
  end if;
  select id, conversation_id into v_prior from ai_context.ingestion_receipts
   where org_id = ${q(body.org_id)}::uuid and provider = ${q(body.provider)} and idempotency_key = ${q(body.idempotency_key)} limit 1;
  if found then raise notice 'RESULT:{"status":200,"duplicate":true}'; return; end if;
  insert into ai_context.sources (org_id, provider, account_label, adapter_version, metadata)
  values (${q(body.org_id)}::uuid, ${q(body.provider)}, ${q(body.account_label || 'default')}, ${q(body.adapter_version)}, ${q(JSON.stringify(body.metadata ?? {}))}::jsonb)
  on conflict (org_id, provider, account_label)
  do update set adapter_version = coalesce(excluded.adapter_version, ai_context.sources.adapter_version), metadata = ai_context.sources.metadata || excluded.metadata, updated_at = now()
  returning id into v_source;
  insert into ai_context.conversations (org_id, source_id, external_conversation_id, title, source_url, model_family, started_at, last_message_at, metadata, content_hash)
  values (${q(body.org_id)}::uuid, v_source, ${q(body.external_conversation_id)}, ${q(body.title)}, ${q(body.source_url)}, ${q(body.model_family)},
          ${q(body.started_at)}::timestamptz, ${q(body.last_message_at)}::timestamptz, ${q(JSON.stringify(body.metadata ?? {}))}::jsonb, ${q(conversationHash)})
  on conflict (source_id, external_conversation_id)
  do update set title = coalesce(excluded.title, ai_context.conversations.title), metadata = ai_context.conversations.metadata || excluded.metadata,
                content_hash = excluded.content_hash, last_message_at = greatest(ai_context.conversations.last_message_at, excluded.last_message_at), ingested_at = now(), updated_at = now()
  returning id into v_conv;
  ${messageInserts}
  insert into ai_context.ingestion_receipts (org_id, provider, idempotency_key, payload_hash, conversation_id, message_count, status, detail)
  values (${q(body.org_id)}::uuid, ${q(body.provider)}, ${q(body.idempotency_key)}, ${q(payloadHash)}, v_conv, ${body.messages.length}, 'accepted',
          jsonb_build_object('inserted_messages', v_inserted, 'ingested_by', ${q(caller)}));
  insert into public.enrich_queue(msg) values (jsonb_build_object('org_id', ${q(body.org_id)}, 'conversation_id', v_conv, 'reason', 'ingest'));
  raise notice 'RESULT:{"status":201,"inserted":%}', v_inserted;
end
$ingest$;`;
    const r = spawnSync('psql', ['-qAt', '-v', 'ON_ERROR_STOP=1', '-d', db], { input: sql, encoding: 'utf8' });
    const line = (r.stderr || '').split('\n').find((l) => l.includes('RESULT:'));
    if (r.status !== 0) return { status: 500, error: (r.stderr || '').split('\n').find((l) => l.includes('ERROR')) || r.stderr };
    return JSON.parse(line.slice(line.indexOf('RESULT:') + 7));
  }
  const count = (sql) => Number(must(sql));

  const fixture = {
    conversationsText: read('core/test/fixtures/claude-export/conversations.json'),
    projectsText: read('core/test/fixtures/claude-export/projects.json'),
  };
  const planA = dryRun(fixture, { orgId: ORG_A, project: 'Synthetic backend project', sourceFile: 'conversations.json' });
  const planB = dryRun(fixture, { orgId: ORG_B, project: 'Synthetic backend project', sourceFile: 'conversations.json' });

  // 1. first import
  const first = planA.envelopes.map((e) => ingest(e, ALICE));
  check('first import accepted for every selected conversation', first.every((r) => r.status === 201), JSON.stringify(first));
  const expectedRows = planA.totals.messages - planA.totals.collapsed_duplicate_messages;
  check('message rows = dry-run messages minus the collapse it predicted', count(`select count(*) from ai_context.messages where org_id='${ORG_A}'`) === expectedRows,
    `${expectedRows} expected`);

  // 2. duplicate replay
  const replayResults = planA.envelopes.map((e) => ingest(e, ALICE));
  check('replay of the same export is a duplicate, nothing written', replayResults.every((r) => r.status === 200 && r.duplicate));
  check('still one receipt per conversation after replay', count(`select count(*) from ai_context.ingestion_receipts where org_id='${ORG_A}'`) === planA.envelopes.length);
  check('one enrichment message per accepted conversation, none for replays', count('select count(*) from public.enrich_queue') === planA.envelopes.length);
  const rerun = dryRun(fixture, { orgId: ORG_A, project: 'Synthetic backend project', sourceFile: 'conversations.json' });
  check('a second dry run of the same export yields identical idempotency keys', JSON.stringify(rerun.envelopes.map((e) => e.idempotency_key)) === JSON.stringify(planA.envelopes.map((e) => e.idempotency_key)));

  // 3. provenance
  const prov = must(`select metadata->'provenance'->>'source_sha256' || '|' || (metadata->'provenance'->>'adapter') || '|' || coalesce(metadata->'provenance'->>'project_uuid','') from ai_context.conversations where org_id='${ORG_A}' limit 1`);
  check('conversation carries source file hash, adapter and project', prov === `${planA.source.sha256}|claude-export-dry-run/1|6f1c0e2a-1b2c-4d3e-8f40-000000000001`, prov);
  check('source row records the adapter version', must(`select adapter_version from ai_context.sources where org_id='${ORG_A}'`) === 'claude-export-dry-run/1');
  check('receipt records who ingested it', must(`select distinct detail->>'ingested_by' from ai_context.ingestion_receipts where org_id='${ORG_A}'`) === ALICE);
  check('no unredacted secret reached a row', count(`select count(*) from ai_context.messages where content ~ '(sk-ant-|fixture\\.person@example\\.com|hunter2|4242 4242|203-555-0147|PRIVATE ATTACHMENT|private reasoning)'`) === 0);

  // 4. tenant isolation
  const crossed = planB.envelopes.map((e) => ingest(e, ALICE));
  check('a member of org A cannot ingest into org B', crossed.every((r) => r.status === 403));
  check('the refused attempt wrote nothing in org B', count(`select count(*) from ai_context.conversations where org_id='${ORG_B}'`) === 0);
  const inB = planB.envelopes.map((e) => ingest(e, BOB));
  check('the same export ingests separately for org B by its own member', inB.every((r) => r.status === 201));
  check('org A and org B have separate sources and conversations',
    count(`select count(distinct source_id) from ai_context.conversations`) === 2 && count(`select count(*) from ai_context.conversations where org_id='${ORG_A}'`) === planA.envelopes.length);
  check('no row joins one org\'s message to the other org\'s conversation',
    count(`select count(*) from ai_context.messages m join ai_context.conversations c on c.id = m.conversation_id where m.org_id <> c.org_id`) === 0);

  // 5. failure is atomic, and a corrected replay then lands
  const broken = JSON.parse(JSON.stringify(planA.envelopes[0]));
  broken.external_conversation_id = 'c0000000-0000-4000-8000-0000000000ff';
  broken.idempotency_key = `${broken.idempotency_key}:broken`;
  broken.messages[2].occurred_at = 'not-a-timestamp';
  const failed = ingest(broken, ALICE);
  check('a bad message fails the whole conversation', failed.status === 500, failed.error);
  check('the failure left no conversation, message or receipt behind',
    count(`select count(*) from ai_context.conversations where external_conversation_id='${broken.external_conversation_id}'`) === 0
    && count(`select count(*) from ai_context.ingestion_receipts where idempotency_key='${broken.idempotency_key}'`) === 0);
  delete broken.messages[2].occurred_at;
  const retried = ingest(broken, ALICE);
  check('the corrected envelope ingests on retry', retried.status === 201);

  // 6. a conversation that grew gets a new receipt, and only the new message is inserted
  const grown = JSON.parse(fixture.conversationsText);
  grown[1].chat_messages.push({ uuid: 'm1000000-0000-4000-8000-000000000003', sender: 'human', created_at: '2026-11-21T09:02:00Z', text: 'Rotated. Thanks.' });
  const planGrown = dryRun({ ...fixture, conversationsText: JSON.stringify(grown) }, { orgId: ORG_A, conversationIds: ['c0000000-0000-4000-8000-000000000002'] });
  const grownResult = ingest(planGrown.envelopes[0], ALICE);
  check('a grown conversation is accepted under a new idempotency key with one new message', grownResult.status === 201 && grownResult.inserted === 1, JSON.stringify(grownResult));
} catch (error) {
  console.error(error);
  failures += 1;
} finally {
  psql(`drop database if exists ${db}`, 'postgres');
}
console.log(failures ? `FAIL ${failures} check(s)` : 'PASS claude export replay (disposable PostgreSQL)');
process.exit(failures ? 1 : 0);
