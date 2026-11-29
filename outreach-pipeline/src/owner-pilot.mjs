import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runDaily } from './pipeline.mjs';

const box = (value) => String(value ?? '').trim().toLowerCase();
const digest = (draft) => createHash('sha256').update(JSON.stringify(
  [draft.id, draft.from_email, draft.to_email, draft.subject, draft.body]
)).digest('hex');
const fixtureAddress = (value) => /^[^\s@]+@[^\s@]+\.(example|test|invalid)$/.test(value);

export function openOwnerPilot(dir, researchFixture) {
  const path = join(dir, 'owner-pilot.json');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let state;
  try { state = JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    state = { settings: { paused: false, preferredNode: 'shiloh', fallback: 'none', maxDrafts: 1, source: 'verified-fixture' },
      drafts: [], events: [], job: null, suppressions: [], outbox: [], inbox: [] };
  }
  function save() {
    const tmp = join(dir, randomUUID() + '.tmp');
    writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' });
    renameSync(tmp, path);
  }
  function event(type, data = {}) {
    state.events.push({ type, at: new Date().toISOString(), ...data });
    save();
  }
  function getDraft(id) {
    const draft = state.drafts.find(d => d.id === id);
    if (!draft) throw new Error('No such draft');
    return draft;
  }
  if (state.job?.status === 'running') {
    state.job.status = 'interrupted';
    event('job.interrupted', { jobId: state.job.id });
  }
  let chain = Promise.resolve();
  function command(action, data = {}) {
    async function transact() {
      if (action === 'settings') {
        if (typeof data.paused !== 'boolean' || !['none', 'ovh'].includes(data.fallback) ||
            !['shiloh', 'ovh'].includes(data.preferredNode) || ![1, 2, 3].includes(data.maxDrafts)) throw new Error('Invalid settings');
        state.settings = { ...state.settings, paused: data.paused, fallback: data.fallback,
          preferredNode: data.preferredNode, maxDrafts: data.maxDrafts };
        event('owner.settings');
      } else if (action === 'research') {
        if (state.settings.paused) throw new Error('Campaign is paused');
        if (!['ready', 'busy', 'offline'].includes(data.shiloh)) throw new Error('Invalid fixture capacity');
        const { preferredNode, fallback, maxDrafts } = state.settings;
        const waiting = preferredNode === 'shiloh' && data.shiloh !== 'ready' && fallback === 'none';
        const node = waiting ? null : (preferredNode === 'shiloh' && data.shiloh !== 'ready' ? 'ovh' : preferredNode);
        state.job = { id: randomUUID(), status: waiting ? 'waiting_for_worker' : 'running', selectedNode: node,
          shilohCapacity: data.shiloh, fallbackUsed: !!node && node !== preferredNode, mode: 'fixture' };
        event(waiting ? 'job.waiting' : 'job.started', { jobId: state.job.id });
        if (waiting) return snapshot();
        try {
          const fixture = await researchFixture();
          const result = await runDaily(fixture);
          for (const d of await fixture.store.listDrafts({ status: 'pending_review' })) {
            if (state.drafts.some(x => box(x.to_email) === box(d.to_email)) || state.suppressions.includes(box(d.to_email))) continue;
            if (!fixtureAddress(box(d.to_email)) || !d.sources?.email || !d.sources?.hooks?.length) continue;
            if (state.drafts.filter(x => x.jobId === state.job.id).length >= maxDrafts) break;
            const draft = { ...d, from_email: 'owner@equity-uprise.example', jobId: state.job.id, approval: null };
            draft.digest = digest(draft);
            state.drafts.push(draft);
          }
          state.job.status = 'review_ready';
          state.job.discovered = result.discovered;
          event('job.review_ready', { jobId: state.job.id });
        } catch (e) {
          state.job.status = 'failed';
          event('job.failed', { jobId: state.job.id });
          throw e;
        }
      } else if (action === 'decide') {
        const draft = getDraft(data.id);
        if (draft.status !== 'pending_review' || data.digest !== digest(draft) ||
            !['approve', 'reject'].includes(data.decision)) throw new Error('Review the current exact draft before deciding');
        draft.status = data.decision === 'approve' ? 'approved' : 'rejected';
        draft.approval = data.decision === 'approve' ? { digest: data.digest, at: new Date().toISOString(), actor: 'fixture-owner' } : null;
        event('owner.' + data.decision, { draftId: draft.id });
      } else if (action === 'mock-send') {
        const draft = getDraft(data.id);
        const to = box(draft.to_email);
        if (state.settings.paused || state.suppressions.includes(to) || state.outbox.some(x => x.to === to)) throw new Error('Send blocked by pause, suppression, or duplicate');
        if (draft.status !== 'approved' || draft.approval?.digest !== digest(draft) ||
            data.digest !== digest(draft) || !fixtureAddress(to)) throw new Error('Exact approval required');
        // Deliberately no provider transport. These identifiers must never be reconciled into a live CRM.
        state.outbox.push({ draftId: draft.id, to, subject: draft.subject, provider: 'mock',
          messageId: 'mock-msg-' + randomUUID(), threadId: 'mock-thread-' + randomUUID(), status: 'mock_sent' });
        draft.status = 'mock_sent';
        event('outbox.mock_sent', { draftId: draft.id });
      } else if (action === 'mock-reply' || action === 'suppress') {
        const row = state.outbox.find(x => x.threadId === data.threadId);
        const to = action === 'mock-reply' ? row?.to : box(data.to);
        if (!to || !fixtureAddress(to)) throw new Error('Unknown fixture recipient or thread');
        if (row && !state.inbox.some(x => x.threadId === row.threadId)) {
          state.inbox.push({ threadId: row.threadId, messageId: 'mock-reply-' + randomUUID(), from: to, status: 'replied' });
        }
        if (!state.suppressions.includes(to)) state.suppressions.push(to);
        for (const draft of state.drafts) if (box(draft.to_email) === to && ['approved', 'pending_review'].includes(draft.status)) {
          draft.status = 'suppressed';
          draft.approval = null;
        }
        event(action === 'mock-reply' ? 'inbox.reply_stop' : 'owner.suppress', { threadId: row?.threadId ?? null });
      } else if (action !== 'status') throw new Error('Unknown action');
      return snapshot();
    }
    const next = chain.then(transact);
    chain = next.catch(() => {});
    return next;
  }
  const snapshot = () => structuredClone({ ...state, liveDelivery: false, authMode: 'local-fixture' });
  return { command };
}
