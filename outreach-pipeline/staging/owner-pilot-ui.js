const access = location.hash.slice(1) || sessionStorage.getItem('pilot-key');
if (access) sessionStorage.setItem('pilot-key', access);
history.replaceState(null, '', '/');
const el = (id) => document.getElementById(id);
function line(root, message, tag = 'p') {
  const node = document.createElement(tag);
  node.textContent = message;
  root.append(node);
  return node;
}
function button(root, label, run) {
  const item = line(root, label, 'button');
  item.type = 'button';
  item.addEventListener('click', run);
}
async function request(action, data = {}) {
  try {
    const response = await fetch('/action', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-fixture-key': access }, body: JSON.stringify({ action, data }) });
    const state = await response.json();
    if (!response.ok) throw new Error(state.error);
    el('notice').textContent = '';
    draw(state);
  } catch (e) { el('notice').textContent = e.message; }
}
function draw(state) {
  for (const [key, value] of Object.entries(state.settings)) {
    const field = el('settings').elements[key];
    if (field?.type === 'checkbox') field.checked = value;
    else if (field) field.value = value;
  }
  const job = state.job;
  el('job').textContent = job ? [job.status, job.selectedNode ?? 'no worker', job.fallbackUsed ? 'fallback' : '', 'fixture only'].filter(Boolean).join(' | ') : 'No run yet';
  el('drafts').replaceChildren();
  for (const d of state.drafts) {
    const root = document.createElement('section');
    el('drafts').append(root);
    line(root, d.subject, 'h3');
    line(root, 'From: ' + d.from_email + ' • To: ' + d.to_email + ' • ' + d.status);
    for (const paragraph of d.body.split('\n\n')) line(root, paragraph);
    line(root, 'Sources: ' + [d.sources.email, ...d.sources.hooks].join(' | '));
    const exact = { id: d.id, digest: d.digest };
    if (d.status === 'pending_review') {
      button(root, 'Approve exact mock draft', () => request('decide', { ...exact, decision: 'approve' }));
      button(root, 'Reject draft', () => request('decide', { ...exact, decision: 'reject' }));
    }
    if (d.status === 'approved') button(root, 'Record mock delivery', () => request('mock-send', exact));
    if (['approved', 'pending_review'].includes(d.status)) button(root, 'Suppress contact', () => request('suppress', { to: d.to_email }));
  }
  el('outbox').replaceChildren();
  for (const row of state.outbox) {
    const replied = state.inbox.some(x => x.threadId === row.threadId);
    line(el('outbox'), row.to + ' | ' + row.messageId + ' | ' + row.threadId + ' | ' + (replied ? 'replied; further contact blocked' : row.status));
    if (!replied) button(el('outbox'), 'Simulate reply', () => request('mock-reply', { threadId: row.threadId }));
  }
  el('events').replaceChildren();
  for (const row of state.events.slice().reverse()) line(el('events'), row.at + ' ' + row.type, 'li');
}
el('settings').addEventListener('submit', e => {
  e.preventDefault();
  const f = e.currentTarget.elements;
  request('settings', { paused: f.paused.checked, preferredNode: f.preferredNode.value, fallback: f.fallback.value, maxDrafts: Number(f.maxDrafts.value) });
});
el('research').addEventListener('submit', e => {
  e.preventDefault();
  request('research', { shiloh: e.currentTarget.elements.shiloh.value });
});
request('status');
