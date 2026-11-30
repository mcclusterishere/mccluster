/* ============================================================
   core.rnd.* — RESEARCH & DEVELOPMENT RECORDS (owner only).

   An R&D record extends a workstream checkpoint with what an
   experiment needs: hypothesis, owner/device, branch or commit, test
   procedure, expected and observed results, evidence references, the
   decision or next step, and, kept apart from the result, whether the
   feature was implemented and released.

     core.rnd.list     read records, newest first, filtered by result,
                       implementation or release status, or text.
     core.rnd.upsert   create a record, or change only the fields sent.

   Storage is ai_context.rnd_records (supabase/pending/ai_context_rnd_records_v1.sql),
   reached only through the service-role RPCs public.ops_rnd_record_*.
   Owner only, twice: this process refuses any actor that is not the
   authenticated owner, and the database refuses (42501) any actor that
   is not an owner member of the house organization. Until the SQL is
   applied both tools answer 503 RND_NOT_APPLIED, never an empty list.

   Contract: docs/control-plane/RND-TRACKER.md
   ============================================================ */

import { rest } from '../supabase.mjs';

export const RND_PENDING_SQL = 'supabase/pending/ai_context_rnd_records_v1.sql';
export const RND_NOT_APPLIED = 'RND_NOT_APPLIED';
export const RESULT_STATUSES = Object.freeze(['idea', 'pending', 'running', 'verified', 'failed', 'inconclusive']);
export const IMPLEMENTATION_STATUSES = Object.freeze(['not_started', 'prototype', 'in_progress', 'implemented', 'abandoned']);
export const RELEASE_STATUSES = Object.freeze(['not_released', 'preview', 'staging', 'released', 'rolled_back']);
const SENSITIVITIES = ['public', 'internal', 'confidential', 'restricted'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECORD_ID = /^[a-z0-9][a-z0-9-]{1,62}$/;
const SQLSTATE_STATUS = { 22023: 400, 22001: 400, 23503: 400, 23514: 400, 42501: 403, 54000: 429 };

export class RndError extends Error {
  constructor(message, { code = 'RND_REFUSED', status = 400 } = {}) { super(message); this.code = code; this.status = status; }
}

export function isNotApplied(error) {
  if (error?.detail?.code === 'PGRST202') return true;
  return error?.status === 404 && /ops_rnd_record_/.test(String(error?.message || ''));
}

function translate(error) {
  if (isNotApplied(error)) {
    return new RndError(`R&D records are not applied on this database (${RND_PENDING_SQL}); nothing was read or written`, { status: 503, code: RND_NOT_APPLIED });
  }
  const sqlstate = String(error?.detail?.code || '');
  if (SQLSTATE_STATUS[sqlstate]) {
    return new RndError(String(error.message || 'R&D record refused').slice(0, 500), {
      status: SQLSTATE_STATUS[sqlstate], code: sqlstate === '42501' ? 'RND_OWNER_REQUIRED' : 'RND_REFUSED'
    });
  }
  return error;
}

async function rpc(name, args) {
  try { return (await rest(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) })).body; }
  catch (error) { throw translate(error); }
}

/* The actor is never an argument: it is the one the broker handed this call. Fast refusal here; the database
   decides for itself whether that id is an owner of the organization. */
export function ownerProvenance(actor) {
  if (actor?.kind !== 'owner' || !UUID.test(String(actor?.user_id || ''))) {
    throw new RndError('R&D records are owner-only; sign in as the house owner', { status: 403, code: 'RND_OWNER_REQUIRED' });
  }
  return { actor_kind: 'owner', actor_id: String(actor.user_id).toLowerCase(), actor_source: String(actor.source || 'control-room').slice(0, 80) };
}

function requireOrg(value) {
  const orgId = String(value ?? '').trim();
  if (!UUID.test(orgId)) throw new RndError('org_id must be a UUID');
  return orgId;
}

const RECORD_FIELDS = ['id', 'title', 'hypothesis', 'owner_device', 'branch', 'commit', 'workstream', 'test_procedure', 'expected_result',
  'observed_result', 'result_status', 'evidence', 'decision', 'next_step', 'implementation_status', 'release_status', 'fixture', 'sensitivity'];

export function normalizeRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new RndError('record must be an object');
  const unknown = Object.keys(record).filter((key) => !RECORD_FIELDS.includes(key));
  if (unknown.length) throw new RndError(`record carries an unknown field: ${unknown.slice(0, 5).join(', ')}`);
  if (typeof record.id !== 'string' || !RECORD_ID.test(record.id)) throw new RndError('record.id must match ^[a-z0-9][a-z0-9-]{1,62}$');
  for (const [field, allowed] of [['result_status', RESULT_STATUSES], ['implementation_status', IMPLEMENTATION_STATUSES], ['release_status', RELEASE_STATUSES], ['sensitivity', SENSITIVITIES]]) {
    if (record[field] !== undefined && record[field] !== null && !allowed.includes(record[field])) throw new RndError(`${field} must be one of ${allowed.join(', ')}`);
  }
  if (record.evidence !== undefined && !Array.isArray(record.evidence)) throw new RndError('evidence must be an array of { label, ref }');
  const out = {};
  for (const key of RECORD_FIELDS) if (record[key] !== undefined) out[key] = typeof record[key] === 'string' && record[key].trim() === '' ? null : record[key];
  return out;
}

const STATUS_FILTER = { type: 'string' };
export const RND_TOOLS = Object.freeze([
  {
    name: 'core.rnd.list',
    title: 'Read R&D records',
    description: 'Owner only. Read Research & Development records (experiments and features from idea to release), newest first, with counts per result status. Filters: result_status, implementation_status, release_status, q (title or hypothesis text). The experiment result and the feature release are separate fields.',
    inputSchema: {
      type: 'object', required: ['org_id'], additionalProperties: false,
      properties: {
        org_id: { type: 'string' },
        result_status: { ...STATUS_FILTER, enum: [...RESULT_STATUSES] },
        implementation_status: { ...STATUS_FILTER, enum: [...IMPLEMENTATION_STATUSES] },
        release_status: { ...STATUS_FILTER, enum: [...RELEASE_STATUSES] },
        q: { type: 'string', maxLength: 100 },
        limit: { type: 'integer', minimum: 1, maximum: 200 }
      }
    }
  },
  {
    name: 'core.rnd.upsert',
    title: 'Create or edit an R&D record',
    description: 'Owner only. Create an R&D record or change only the fields sent (a field sent as "" is cleared). verified and failed results need an observed result and at least one evidence reference; released needs implementation_status implemented. Evidence is references only (https, repo:, commit:, pr:, doc:, receipt:, test:), never private paths, photos, coordinates or voice samples.',
    inputSchema: {
      type: 'object', required: ['org_id', 'record'], additionalProperties: false,
      properties: { org_id: { type: 'string' }, record: { type: 'object', required: ['id'] } }
    }
  }
]);

export async function callRndTool(name, args = {}, options = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new RndError('arguments must be an object');
  const provenance = ownerProvenance(options?.actor);
  const orgId = requireOrg(args.org_id);

  if (name === 'core.rnd.list') {
    const unknown = Object.keys(args).filter((key) => !['org_id', 'result_status', 'implementation_status', 'release_status', 'q', 'limit'].includes(key));
    if (unknown.length) throw new RndError(`unknown argument: ${unknown.join(', ')}`);
    const filter = {};
    for (const [key, allowed] of [['result_status', RESULT_STATUSES], ['implementation_status', IMPLEMENTATION_STATUSES], ['release_status', RELEASE_STATUSES]]) {
      if (args[key] !== undefined && args[key] !== null && args[key] !== '') {
        if (!allowed.includes(args[key])) throw new RndError(`${key} must be one of ${allowed.join(', ')}`);
        filter[key] = args[key];
      }
    }
    if (typeof args.q === 'string' && args.q.trim()) filter.q = args.q.trim().slice(0, 100);
    const limit = Math.min(200, Math.max(1, Number(args.limit || 100)));
    const result = await rpc('ops_rnd_record_list', { p_org: orgId, p_provenance: provenance, p_filter: filter, p_limit: limit });
    return { org_id: orgId, filter, ...result, canonical_store: 'ai_context.rnd_records' };
  }

  if (name === 'core.rnd.upsert') {
    const unknown = Object.keys(args).filter((key) => !['org_id', 'record'].includes(key));
    if (unknown.length) throw new RndError(`unknown argument: ${unknown.join(', ')}`);
    const record = normalizeRecord(args.record);
    const result = await rpc('ops_rnd_record_upsert', { p_org: orgId, p_record: record, p_provenance: provenance });
    return { org_id: orgId, ...result, canonical_store: 'ai_context.rnd_records',
      safety: { queues_jobs: false, code_changes: false, deploys: false, communications: false, spending: false } };
  }

  throw Object.assign(new Error(`Unknown R&D tool: ${name}`), { status: 404 });
}
