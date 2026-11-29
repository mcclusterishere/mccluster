import { createHash } from 'node:crypto';

/* CLAUDE EXPORT ADAPTER — DRY RUN ONLY.
 *
 * Turns a user-selected slice of a Claude data export (conversations.json, optionally projects.json) or a local
 * JSONL fixture into the exact envelopes the `context-ingest` Edge Function accepts (docs/control-plane/AI-HARNESS.md
 * → Ingestion contract), redacting secrets and personal identifiers and dropping media, and reports what would be
 * imported. This module has no network or database code: it cannot import anything. Sending is a separate,
 * owner-approved step that does not exist yet.
 *
 * Limits that make it a selection, never a full-account ingest:
 *   - a selector is required (one project, or explicit conversation ids); there is no "all";
 *   - at most MAX_CONVERSATIONS conversations per run;
 *   - attachments, files, images, extracted file text, thinking blocks and tool payloads are dropped and counted. */

export const ADAPTER_VERSION = 'claude-export-dry-run/1';
export const PROVIDER = 'claude';
export const MAX_CONVERSATIONS = 25;
export const MAX_MESSAGES = 5000; // context-ingest refuses larger batches (413)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export class DryRunError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/* Order matters: specific credential shapes before generic ones, so a key is not half-matched as a phone number. */
const REDACTIONS = [
  ['private_key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ['anthropic_key', /\bsk-ant-[A-Za-z0-9_-]{16,}/g],
  ['openai_key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/g],
  ['github_token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g],
  ['aws_key', /\bAKIA[0-9A-Z]{16}\b/g],
  ['slack_token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/g],
  ['stripe_key', /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g],
  ['mccluster_key', /\bmcc_live_[A-Za-z0-9_-]{8,}/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  ['bearer_token', /\b[Bb]earer\s+[A-Za-z0-9._~+/-]{16,}=*/g],
  ['secret_assignment', /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["']?[^\s"']{6,}/gi],
  ['url_credentials', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi],
  ['email', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g],
  ['card_number', /\b(?:\d[ -]?){13,19}\b/g],
  ['us_ssn', /\b\d{3}-\d{2}-\d{4}\b/g],
  ['phone', /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g],
];

function luhn(digits) {
  let sum = 0; let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i]);
    if (double) { d *= 2; if (d > 9) d -= 9; }
    sum += d; double = !double;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

/* Returns the redacted text and one entry per redaction (kind, offset in the redacted output, original length).
 * The original value is never returned. */
export function redact(text) {
  let out = String(text ?? '');
  const found = [];
  for (const [kind, pattern] of REDACTIONS) {
    out = out.replace(pattern, (match, ...rest) => {
      if (kind === 'card_number' && !luhn(match.replace(/\D/g, ''))) return match;
      if (kind === 'phone' && match.replace(/\D/g, '').length < 10) return match;
      const offset = rest.at(-2);
      found.push({ kind, offset, length: match.length });
      return `[REDACTED:${kind}]`;
    });
  }
  return { text: out, redactions: found };
}

function mapRole(sender) {
  if (sender === 'human' || sender === 'user') return 'user';
  if (sender === 'assistant') return 'assistant';
  if (sender === 'system') return 'system';
  return 'other';
}

/* Text the person and Claude actually exchanged. Everything else is dropped and counted. */
function messageText(message, dropped) {
  const blocks = Array.isArray(message?.content) ? message.content : null;
  let text = '';
  if (blocks && blocks.length) {
    for (const block of blocks) {
      if (block?.type === 'text' && typeof block.text === 'string') text += (text ? '\n\n' : '') + block.text;
      else if (block?.type === 'thinking') dropped.thinking_blocks += 1;
      else if (block?.type === 'tool_use' || block?.type === 'tool_result') dropped.tool_blocks += 1;
      else if (block?.type === 'image' || block?.type === 'document') dropped.media_blocks += 1;
      else dropped.other_blocks += 1;
    }
  } else if (typeof message?.text === 'string') {
    text = message.text;
  }
  const attachments = Array.isArray(message?.attachments) ? message.attachments : [];
  const files = Array.isArray(message?.files) ? message.files : [];
  dropped.attachments += attachments.length;
  dropped.attachment_text_chars += attachments.reduce((n, a) => n + String(a?.extracted_content || '').length, 0);
  dropped.files += files.length;
  return text;
}

function emptyDropped() {
  return { attachments: 0, attachment_text_chars: 0, files: 0, media_blocks: 0, thinking_blocks: 0, tool_blocks: 0, other_blocks: 0, empty_messages: 0 };
}

export function normalizeConversation(conversation, { orgId, accountLabel = 'default', sourceFile = null, sourceSha256 = null, project = null } = {}) {
  if (!UUID.test(String(orgId || ''))) throw new DryRunError('org_required', 'an org id (uuid) is required: context-ingest scopes every receipt to one org');
  const externalId = String(conversation?.uuid || conversation?.id || '').trim();
  if (!externalId) throw new DryRunError('conversation_id_missing', 'a conversation has no uuid');
  const raw = conversation?.chat_messages ?? conversation?.messages;
  if (!Array.isArray(raw)) throw new DryRunError('messages_missing', `conversation ${externalId} has no chat_messages array`);
  if (raw.length > MAX_MESSAGES) throw new DryRunError('too_many_messages', `conversation ${externalId} has ${raw.length} messages; context-ingest accepts at most ${MAX_MESSAGES}`);

  const dropped = emptyDropped();
  const redactionCounts = {};
  const redactionLog = [];
  const roles = {};
  const messages = [];
  const seenKeys = new Set();
  let collapsed = 0;

  raw.forEach((message, index) => {
    const role = mapRole(message?.sender ?? message?.role);
    const text = messageText(message, dropped);
    if (!text.trim()) { dropped.empty_messages += 1; return; }
    const { text: clean, redactions } = redact(text);
    for (const r of redactions) {
      redactionCounts[r.kind] = (redactionCounts[r.kind] || 0) + 1;
      redactionLog.push({ ordinal: messages.length, ...r });
    }
    // context-ingest dedupes messages on (conversation, sha256(role + content), role): report the collapse
    const key = `${role}\n${clean}`;
    if (seenKeys.has(key)) collapsed += 1; else seenKeys.add(key);
    roles[role] = (roles[role] || 0) + 1;
    const occurred = message?.created_at && !Number.isNaN(Date.parse(message.created_at)) ? new Date(message.created_at).toISOString() : undefined;
    messages.push({
      id: message?.uuid ? String(message.uuid) : undefined,
      role,
      content: clean,
      occurred_at: occurred,
      ordinal: messages.length,
      metadata: { source_index: index, redactions: redactions.length },
    });
  });

  const { text: title, redactions: titleRedactions } = redact(conversation?.name || conversation?.title || '');
  for (const r of titleRedactions) redactionCounts[`title_${r.kind}`] = (redactionCounts[`title_${r.kind}`] || 0) + 1;

  const contentDigest = sha256(messages.map((m) => `${m.role}\n${m.content}`).join('\n---\n'));
  const envelope = {
    org_id: orgId,
    provider: PROVIDER,
    account_label: accountLabel,
    adapter_version: ADAPTER_VERSION,
    external_conversation_id: externalId,
    title: title || undefined,
    model_family: conversation?.model ? String(conversation.model) : undefined,
    started_at: conversation?.created_at || undefined,
    last_message_at: conversation?.updated_at || messages.at(-1)?.occurred_at || undefined,
    metadata: {
      provenance: {
        adapter: ADAPTER_VERSION,
        source_file: sourceFile ? String(sourceFile).split(/[\\/]/).pop() : null,
        source_sha256: sourceSha256,
        project_uuid: project?.uuid || conversation?.project_uuid || null,
        project_name: project?.name ? redact(project.name).text : null,
        exported_message_count: raw.length,
        dry_run: true,
      },
      redaction_counts: redactionCounts,
      dropped,
    },
    // a re-export with the same redacted content replays as a duplicate; a conversation that grew gets a new receipt
    idempotency_key: `${ADAPTER_VERSION}:${externalId}:${contentDigest}`,
    messages,
  };
  return {
    envelope: JSON.parse(JSON.stringify(envelope)), // drop undefined fields exactly as JSON transport would
    report: {
      external_conversation_id: externalId,
      title: title || null,
      messages_in_export: raw.length,
      messages_to_import: messages.length,
      by_role: roles,
      chars_to_import: messages.reduce((n, m) => n + m.content.length, 0),
      redactions: redactionCounts,
      redaction_log: redactionLog,
      dropped,
      collapsed_duplicate_messages: collapsed,
      idempotency_key: envelope.idempotency_key,
    },
  };
}

export function parseExport({ conversationsText = null, jsonlText = null, projectsText = null } = {}) {
  let conversations;
  if (jsonlText != null) {
    conversations = [];
    String(jsonlText).split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      try { conversations.push(JSON.parse(line)); }
      catch { throw new DryRunError('invalid_jsonl', `line ${i + 1} is not valid JSON`); }
    });
  } else if (conversationsText != null) {
    try { conversations = JSON.parse(conversationsText); }
    catch { throw new DryRunError('invalid_json', 'conversations.json is not valid JSON'); }
    if (!Array.isArray(conversations)) throw new DryRunError('invalid_export', 'conversations.json must be an array');
  } else {
    throw new DryRunError('input_required', 'pass a Claude conversations.json or a JSONL fixture');
  }
  let projects = [];
  if (projectsText != null) {
    try { projects = JSON.parse(projectsText); } catch { throw new DryRunError('invalid_json', 'projects.json is not valid JSON'); }
    if (!Array.isArray(projects)) throw new DryRunError('invalid_export', 'projects.json must be an array');
  }
  return { conversations, projects };
}

/* The one selection rule: a project or explicit ids, never everything. */
export function selectConversations({ conversations, projects = [] }, { project = null, conversationIds = null } = {}) {
  if (!project && !(conversationIds && conversationIds.length)) {
    throw new DryRunError('selection_required', 'choose one project (--project) or explicit conversations (--conversations); full-account ingestion is not offered');
  }
  if (project && conversationIds?.length) throw new DryRunError('selection_ambiguous', 'choose a project or conversation ids, not both');
  let chosenProject = null;
  let selected;
  if (project) {
    chosenProject = projects.find((p) => p?.uuid === project || p?.name === project) || null;
    const projectUuid = chosenProject?.uuid || (UUID.test(project) ? project : null);
    if (!projectUuid) throw new DryRunError('project_not_found', `no project "${project}" in projects.json`);
    selected = conversations.filter((c) => c?.project_uuid === projectUuid || c?.project?.uuid === projectUuid);
    if (!selected.length) throw new DryRunError('project_empty', 'the export links no conversations to that project; select conversations by id instead');
  } else {
    const wanted = new Set(conversationIds);
    selected = conversations.filter((c) => wanted.has(c?.uuid || c?.id));
    const missing = [...wanted].filter((id) => !selected.some((c) => (c?.uuid || c?.id) === id));
    if (missing.length) throw new DryRunError('conversation_not_found', `${missing.length} selected conversation id(s) are not in the export`);
  }
  if (selected.length > MAX_CONVERSATIONS) {
    throw new DryRunError('selection_too_large', `${selected.length} conversations selected; a dry run covers at most ${MAX_CONVERSATIONS}`);
  }
  return { selected, project: chosenProject };
}

export function dryRun(input, { orgId, accountLabel = 'default', project = null, conversationIds = null, sourceFile = null } = {}) {
  const sourceText = input.jsonlText ?? input.conversationsText ?? '';
  const sourceSha256 = sha256(String(sourceText));
  const parsed = parseExport(input);
  const { selected, project: chosen } = selectConversations(parsed, { project, conversationIds });
  const results = selected.map((c) => normalizeConversation(c, { orgId, accountLabel, sourceFile, sourceSha256, project: chosen }));
  const keys = new Set();
  for (const r of results) {
    if (keys.has(r.envelope.idempotency_key)) throw new DryRunError('duplicate_selection', `conversation ${r.envelope.external_conversation_id} appears twice in the selection`);
    keys.add(r.envelope.idempotency_key);
  }
  const totals = results.reduce((t, { report }) => {
    t.conversations += 1;
    t.messages += report.messages_to_import;
    t.chars += report.chars_to_import;
    for (const [k, v] of Object.entries(report.redactions)) t.redactions[k] = (t.redactions[k] || 0) + v;
    for (const [k, v] of Object.entries(report.dropped)) t.dropped[k] = (t.dropped[k] || 0) + v;
    t.collapsed_duplicate_messages += report.collapsed_duplicate_messages;
    return t;
  }, { conversations: 0, messages: 0, chars: 0, redactions: {}, dropped: emptyDropped(), collapsed_duplicate_messages: 0 });
  return {
    schema: 'mccluster-claude-export-dry-run/1',
    mode: 'dry_run',
    would_post_to: 'supabase/functions/context-ingest (not called)',
    org_id: orgId,
    provider: PROVIDER,
    adapter_version: ADAPTER_VERSION,
    source: { file: sourceFile ? String(sourceFile).split(/[\\/]/).pop() : null, sha256: sourceSha256, conversations_in_export: parsed.conversations.length },
    selection: { project: chosen ? { uuid: chosen.uuid, name: redact(chosen.name || '').text } : null, conversation_ids: conversationIds || null },
    totals,
    conversations: results.map((r) => r.report),
    envelopes: results.map((r) => r.envelope),
  };
}
