import { rest } from '../supabase.mjs';
import { createDeviceService } from './devices.mjs';
import { PRIME_IMAGE, validImageInput, validImageOutput } from './prime-image-contract.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NODE = /^node_[0-9a-f]{32}$/;
const DISCOVERY = { supported: false, target: 'prime', node_id: null, implementation: PRIME_IMAGE.implementation, ready: false, reason: 'unsupported' };

function error(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}
function invalid() {
  throw error('PRIME_IMAGE_INVALID', 'Select Prime, confirm the request and provide a short plain-text prompt.', 400);
}
function fields(value, required) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === required.length && required.every(key => Object.hasOwn(value, key));
}

export function createPrimeImageService({ restImpl = rest, env = process.env } = {}) {
  const devices = createDeviceService({ restImpl });
  async function rpc(name, args) {
    const { body } = await restImpl('rpc/' + name, { method: 'POST', body: JSON.stringify(args) });
    return body;
  }
  async function discover(args, { actor } = {}) {
    await devices.requireOwner(args?.org_id, actor);
    if (!fields(args, ['org_id'])) invalid();
    const node = env.CORE_PRIME_IMAGE_NODE_ID;
    if (!NODE.test(node || '')) return { ...DISCOVERY, supported: true, reason: 'unpaired' };
    try {
      const reason = await rpc('compute_prime_image_readiness', { p_org_id: args.org_id, p_node_id: node });
      if (!['ready', 'unpaired', 'offline', 'unavailable'].includes(reason)) return { ...DISCOVERY };
      return { ...DISCOVERY, supported: true, ready: reason === 'ready', node_id: reason === 'ready' ? node : null, reason };
    } catch { return { ...DISCOVERY }; }
  }
  async function read(args, { actor } = {}) {
    await devices.requireOwner(args?.org_id, actor);
    if (!fields(args, ['org_id', 'job_id']) || !UUID.test(args.job_id || '')) invalid();
    return project(args.org_id, args.job_id, actor.user_id);
  }
  async function project(org, id, owner) {
    const node = env.CORE_PRIME_IMAGE_NODE_ID;
    if (!NODE.test(node || '')) throw error('PRIME_IMAGE_UNPAIRED', 'Prime pairing is unavailable.');
    const qs = new URLSearchParams({ org_id: 'eq.' + org, id: 'eq.' + id, capability: 'eq.' + PRIME_IMAGE.capability,
      implementation: 'eq.' + PRIME_IMAGE.implementation, 'metadata->>owner_id': 'eq.' + owner,
      select: 'id,org_id,status,attempts,max_attempts,capability,implementation,metadata,requirements,output', limit: '1' });
    const { body: rows } = await restImpl('ops_compute_tasks?' + qs);
    const t = rows?.[0];
    if (!t || t.id !== id || t.org_id !== org || t.capability !== PRIME_IMAGE.capability || t.implementation !== PRIME_IMAGE.implementation ||
        t.requirements?.node_id !== node || t.metadata?.owner_id !== owner || t.max_attempts !== 1 ||
        t.metadata?.source !== 'owner-prime-image' || t.metadata?.target !== 'prime' || t.metadata?.consent !== true) {
      throw error('PRIME_IMAGE_NOT_FOUND', 'Image job is unavailable.', 404);
    }
    const view = { job_id: id, target: 'prime', node_id: node, status: 'pending' };
    if (['queued', 'leased', 'running'].includes(t.status)) return view;
    if (['failed', 'canceled', 'dead'].includes(t.status)) return { ...view, status: 'failed' };
    if (t.status === 'done' && t.attempts === 1 && validImageOutput(t.output)) {
      const q = new URLSearchParams({ task_id: 'eq.' + id, attempt: 'eq.1', select: 'id,task_id,node_id,attempt,status,implementation,completed_at', limit: '2' });
      const { body: leases } = await restImpl('ops_compute_leases?' + q);
      const lease = leases?.[0];
      if (leases?.length === 1 && UUID.test(lease?.id || '') && lease.task_id === id && lease.node_id === node && lease.status === 'done' &&
          lease.implementation === PRIME_IMAGE.implementation && lease.attempt === 1 && Number.isFinite(Date.parse(lease.completed_at))) {
        return { ...view, status: 'completed', receipt: { lease_id: lease.id, node_id: node, attempt: 1, ...t.output } };
      }
    }
    throw error('PRIME_IMAGE_RECEIPT_MISMATCH', 'Prime has not returned a matching signed completion.', 502);
  }
  async function submit(args, { actor } = {}) {
    await devices.requireOwner(args?.org_id, actor);
    if (!fields(args, ['org_id', 'node_id', 'target', 'implementation', 'request_id', 'prompt', 'mode', 'consent']) ||
        args.target !== 'prime' || args.implementation !== PRIME_IMAGE.implementation || args.consent !== true ||
        !NODE.test(args.node_id || '') || !UUID.test(args.request_id || '') ||
        !validImageInput({ prompt: args.prompt, mode: args.mode })) invalid();
    if (args.node_id !== env.CORE_PRIME_IMAGE_NODE_ID) throw error('PRIME_IMAGE_UNPAIRED', 'The selected Prime identity is unavailable.');
    let accepted;
    try {
      accepted = await rpc('compute_enqueue_prime_image', { p_org_id: args.org_id, p_owner: actor.user_id,
        p_node_id: args.node_id, p_request_id: args.request_id, p_prompt: args.prompt, p_mode: args.mode });
    } catch (err) {
      const reason = err?.detail?.message || err.message;
      if (reason === 'PRIME_IMAGE_BUSY') throw error(reason, 'Prime already has an image job in progress.');
      if (reason === 'PRIME_IMAGE_CONFLICT') throw error(reason, 'This request ID already belongs to another image request.');
      if (reason === 'PRIME_IMAGE_OWNER_REQUIRED') throw error(reason, 'House owner access is required.', 403);
      if (reason === 'PRIME_IMAGE_UNAVAILABLE') throw error(reason, 'Prime is unavailable or has not advertised this generator.');
      throw error('PRIME_IMAGE_UNSUPPORTED', 'The image job lane is unavailable.', 503);
    }
    if (!UUID.test(accepted?.job_id || '')) throw error('PRIME_IMAGE_UNSUPPORTED', 'The image job lane is unavailable.', 503);
    return project(args.org_id, accepted.job_id, actor.user_id);
  }
  return { discover, submit, get: read };
}
