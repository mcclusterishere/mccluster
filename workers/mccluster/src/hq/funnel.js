/* EQUITY UPRISE HQ — the free lab, cohort pilots and owner operations, on the existing /v1/hq routes.

   Contract: docs/design/equity-uprise-building/HQ-FUNNEL-LAB-PILOT.md. Content (synthetic machine, checks, answers,
   rubric): docs/design/equity-uprise-building/production/hq-free-lab-v1.json. Tables:
   supabase/pending/20261129120000_hq_free_lab_pilot_v1.sql plus the canonical stores it reuses:
   learning_lab_sessions / learning_evidence_events (the lab evidence, hash-chained), action_cohorts /
   action_cohort_members (pilot seats), orgs (partner orgs), leads (the CRM contact), control_audit (every write),
   events (funnel counts; no identity, no evidence, no payment detail).

   Who: signed in is the M Account (authUser). Owner operations are the house owner (requireHouseOwner). A
   facilitator is the account named on a pilot (hq_pilot_cohorts.facilitator_user_id) and sees only that pilot's
   runs. A learner sees only their own run. A shared report link shows a redacted report and nothing else.

   Learner
   GET  /v1/hq/lab/:lab                         public content; signed in, also my run (resume), grade and record
   POST /v1/hq/lab/:lab/checkin                 F1: start or resume (free, or a pilot I hold a seat in)
   POST /v1/hq/lab/:lab/check                   F5: run one diagnostic check
   POST /v1/hq/lab/:lab/diagnose                F5: name the fault (feedback; retries)
   POST /v1/hq/lab/:lab/fix                     F5: choose the fix (feedback; retries)
   POST /v1/hq/lab/:lab/report                  F6: finish; the report is built from my recorded selections
   GET  /v1/hq/lab/:lab/report?session=<id>     my report (latest finished run when no session is named)
   POST /v1/hq/lab/:lab/report/export           I printed or saved my report (funnel count)
   POST /v1/hq/lab/:lab/report/share            create a revocable link to a redacted copy (secret shown once)
   POST /v1/hq/lab/:lab/report/share/:id/revoke
   GET  /v1/hq/lab/shared/:secret               anyone with the link: the redacted report, or 404 once revoked
   Funnel and partners
   POST /v1/hq/funnel/tour                      one tour view per browser visit (skipped under GPC / DNT)
   GET  /v1/hq/pilot/terms                      seat limits and whether a price and checkout exist
   POST /v1/hq/pilot/requests                   a booking request (school, workforce program, repair shop)
   GET  /v1/hq/pilot/quote/:secret              the partner's view of their quote, with payment state
   POST /v1/hq/pilot/quote/:secret/accept
   POST /v1/hq/pilot/quote/:secret/checkout     Stripe Checkout for the quoted amount, when the owner allows it
   Facilitator (or house owner)
   GET  /v1/hq/facilitate                       my pilots, their seats and runs
   GET  /v1/hq/facilitate/runs/:session         a run's evidence chain and the automated rubric suggestion
   POST /v1/hq/facilitate/runs/:session/grade   a grade against the versioned rubric
   POST /v1/hq/facilitate/runs/:session/complete   an internal completion record from the latest grade
   House owner
   GET  /v1/hq/admin/pilots                     settings, requests, pilots
   POST /v1/hq/admin/pilot/settings             price per seat (nullable), seat limits, checkout and live switches
   POST /v1/hq/admin/pilot/requests/:id/quote | decline | cancel | schedule
   POST /v1/hq/admin/pilots/:id/seats           grant a seat by account ID
   POST /v1/hq/admin/pilots/:id/seats/:user/revoke
   POST /v1/hq/admin/pilots/:id/assign          facilitator and lab
   POST /v1/hq/admin/completions/:id/revoke
   GET  /v1/hq/admin/funnel                     counts and conversion by source */
import FREE_LAB from '../../../../docs/design/equity-uprise-building/production/hq-free-lab-v1.json' with { type: 'json' };
import { bad, q, uuid, text, readJson, sha256Hex, shortRef, db, one, audit, signedIn } from './common.js';
import { stripeRequest } from '../whip/stripe.js';
import { returnOrigin } from '../platform/hosts.generated.js';

export const LABS = new Map(FREE_LAB.labs.map((l) => [l.lab_id, l]));
export const PILOT_OFFERING = 'hq-cohort-pilot';
export const FUNNEL_STAGES = ['hq_tour_view', 'hq_lab_start', 'hq_lab_complete', 'hq_report_export', 'hq_pilot_inquiry'];
const LAB_ID = /^[a-z][a-z0-9-]{2,63}$/;
const SECRET = /^[A-Za-z0-9_-]{32,64}$/;
const SOURCE = /^[a-z0-9_-]{1,40}$/;
const ORG_TYPES = new Set(['school', 'workforce_program', 'repair_shop', 'other']);
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/* ---------- small pieces ---------- */
export function cleanSource(value) {
  const v = String(value ?? '').trim().toLowerCase();
  return SOURCE.test(v) ? v : 'direct';
}
function secret() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/* A deterministic UUID for one funnel fact, so a retried or repeated call writes the same events row once. */
export async function funnelEventId(name, key) {
  const h = await sha256Hex(`hq-funnel:${name}:${key}`);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/* public.events, the existing first-party analytics store. Only the stage name, the funnel tag and the source go in:
   no account, no evidence, no answers, no payment detail. Best effort: a missing events table never breaks a lab. */
export async function recordFunnel(env, name, key, source) {
  if (!FUNNEL_STAGES.includes(name)) throw new Error(`unknown funnel stage ${name}`);
  const id = await funnelEventId(name, key);
  try {
    await db(env, 'events?on_conflict=id', { method: 'POST', prefer: 'resolution=ignore-duplicates', body: { id, name, path: '/hq/', props: { funnel: 'hq', source: cleanSource(source) } } });
    return { recorded: true, id };
  } catch (error) {
    return { recorded: false, reason: error?.extra?.state || 'events_unavailable' };
  }
}
function privacySignal(request) {
  return request.headers.get('sec-gpc') === '1' || request.headers.get('dnt') === '1';
}
function labOrRefuse(labId) {
  const lab = LAB_ID.test(labId) ? LABS.get(labId) : null;
  if (!lab) throw bad('There is no lab with that ID', 404, { state: 'unknown' });
  return lab;
}
async function maybeUser(request, env, options) {
  if (!request.headers.get('authorization')) return null;
  try { const u = await options.authUser(request, env); return u?.id ? u : null; } catch { return null; }
}
async function isHouseOwner(request, env, options) {
  try { await options.requireHouseOwner(request, env); return true; } catch { return false; }
}

/* ---------- public content: never the answers ---------- */
function publicLab(lab) {
  return {
    lab_id: lab.lab_id, version: lab.version, title: lab.title, short: lab.short, minutes: lab.minutes,
    synthetic: true, synthetic_notice: FREE_LAB.synthetic_notice, floors: lab.floors, machine: lab.machine,
    symptoms: lab.symptoms,
    checks: lab.checks.map((c) => ({ check_id: c.check_id, label: c.label })),
    diagnoses: lab.diagnoses.map((d) => ({ diagnosis_id: d.diagnosis_id, label: d.label })),
    fixes: lab.fixes.map((f) => ({ fix_id: f.fix_id, label: f.label })),
    rubric: { rubric_id: lab.rubric.rubric_id, version: lab.rubric.version, criteria: lab.rubric.criteria.map((c) => ({ criterion_id: c.criterion_id, label: c.label })), levels: lab.rubric.levels },
  };
}

/* ---------- the run state, rebuilt from the evidence chain every time ---------- */
const ACTION = { checkin: 'hq.lab.checkin', check: 'hq.lab.check', diagnose: 'hq.lab.diagnose', fix: 'hq.lab.fix', report: 'hq.lab.report' };
async function evidence(env, sessionId) {
  return (await db(env, `learning_evidence_events?session_id=eq.${q(sessionId)}&select=seq,event_type,action_id,status,payload,occurred_at,event_hash&order=seq.asc&limit=500`)) || [];
}
export function stateFrom(lab, events) {
  const checks = [];
  const diagnoses = [];
  const fixes = [];
  let finished = null;
  for (const e of events) {
    const p = e.payload || {};
    if (e.action_id === ACTION.check) {
      const c = lab.checks.find((x) => x.check_id === p.check_id);
      if (c && !checks.some((x) => x.check_id === c.check_id)) checks.push({ check_id: c.check_id, label: c.label, result: c.result, relevant: c.relevant, at: e.occurred_at });
    }
    if (e.action_id === ACTION.diagnose) {
      const d = lab.diagnoses.find((x) => x.diagnosis_id === p.diagnosis_id);
      if (d) diagnoses.push({ diagnosis_id: d.diagnosis_id, label: d.label, correct: d.correct, feedback: d.feedback, at: e.occurred_at });
    }
    if (e.action_id === ACTION.fix) {
      const f = lab.fixes.find((x) => x.fix_id === p.fix_id);
      if (f) fixes.push({ fix_id: f.fix_id, label: f.label, correct: f.correct, feedback: f.feedback, at: e.occurred_at });
    }
    if (e.action_id === ACTION.report) finished = e.occurred_at;
  }
  const diagnosed = diagnoses.findIndex((d) => d.correct);
  const fixed = fixes.findIndex((f) => f.correct);
  return {
    checked_in: events.some((e) => e.action_id === ACTION.checkin),
    checks, diagnoses, fixes,
    diagnosed: diagnosed >= 0, diagnosed_on_attempt: diagnosed >= 0 ? diagnosed + 1 : null,
    fixed: fixed >= 0, fixed_on_attempt: fixed >= 0 ? fixed + 1 : null,
    finished_at: finished,
    step: finished ? 'F6' : events.some((e) => e.action_id === ACTION.checkin) ? 'F5' : 'F1',
  };
}
/* The rubric's automated suggestion, from the recorded selections only. */
export function autoScore(lab, state) {
  const relevant = state.checks.filter((c) => c.relevant).length;
  const irrelevant = state.checks.filter((c) => !c.relevant).length;
  const byAttempt = (n) => (n === 1 ? 3 : n === 2 ? 2 : n ? 1 : 0);
  const scores = {
    evidence: Math.min(3, relevant),
    diagnosis: byAttempt(state.diagnosed_on_attempt),
    fix: byAttempt(state.fixed_on_attempt),
    efficiency: Math.max(0, 3 - irrelevant),
  };
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  return { rubric_id: lab.rubric.rubric_id, rubric_version: lab.rubric.version, scores, total, max_total: lab.rubric.criteria.length * 3, threshold: lab.rubric.completion_threshold };
}

/* ---------- seats ---------- */
async function mUid(env, userId) {
  return one(await db(env, `m_auth_user_links?auth_user_id=eq.${q(userId)}&select=m_uid&limit=1`))?.m_uid || null;
}
async function holdsSeat(env, pilot, userId) {
  const person = await mUid(env, userId);
  if (!person) return false;
  return Boolean(one(await db(env, `action_cohort_members?cohort_id=eq.${q(pilot.cohort_id)}&m_uid=eq.${q(person)}&select=m_uid&limit=1`)));
}
async function myAssignments(env, user, lab) {
  const person = await mUid(env, user.id);
  if (!person) return [];
  const seats = (await db(env, `action_cohort_members?m_uid=eq.${q(person)}&select=cohort_id&limit=50`)) || [];
  if (!seats.length) return [];
  const pilots = (await db(env, `hq_pilot_cohorts?cohort_id=in.(${seats.map((s) => q(s.cohort_id)).join(',')})&lab_id=eq.${q(lab.lab_id)}&status=in.(scheduled,running)&select=id,org_id,cohort_id,starts_on,ends_on&limit=20`)) || [];
  const orgs = pilots.length ? (await db(env, `orgs?id=in.(${pilots.map((p) => q(p.org_id)).join(',')})&select=id,name`)) || [] : [];
  return pilots.map((p) => ({ pilot_id: p.id, org_name: orgs.find((o) => o.id === p.org_id)?.name || 'Pilot', starts_on: p.starts_on, ends_on: p.ends_on }));
}

/* ---------- learner routes ---------- */
async function openRun(env, user, lab, pilotId) {
  const filter = pilotId ? `pilot_cohort_id=eq.${q(pilotId)}` : 'pilot_cohort_id=is.null';
  return one(await db(env, `hq_lab_runs?user_id=eq.${q(user.id)}&lab_id=eq.${q(lab.lab_id)}&${filter}&completed_at=is.null&select=*&order=started_at.desc&limit=1`));
}
async function latestRun(env, user, lab) {
  return one(await db(env, `hq_lab_runs?user_id=eq.${q(user.id)}&lab_id=eq.${q(lab.lab_id)}&select=*&order=started_at.desc&limit=1`));
}
async function runView(env, lab, run) {
  if (!run) return null;
  const state = stateFrom(lab, await evidence(env, run.session_id));
  const grade = one(await db(env, `hq_lab_grades?session_id=eq.${q(run.session_id)}&select=id,rubric_id,rubric_version,scores,total,max_total,feedback,created_at&order=created_at.desc&limit=1`));
  const completion = one(await db(env, `hq_lab_completions?session_id=eq.${q(run.session_id)}&select=id,issued_at,revoked_at,rubric_version,record_sha256&limit=1`));
  const shares = run.completed_at ? ((await db(env, `hq_lab_report_shares?session_id=eq.${q(run.session_id)}&revoked_at=is.null&select=id,created_at&order=created_at.desc&limit=10`)) || []) : [];
  let seat = null;
  if (run.pilot_cohort_id) {
    const pilot = one(await db(env, `hq_pilot_cohorts?id=eq.${q(run.pilot_cohort_id)}&select=id,cohort_id,status&limit=1`));
    seat = pilot ? (await holdsSeat(env, pilot, run.user_id) ? 'active' : 'revoked') : 'revoked';
  }
  return {
    session_id: run.session_id, pilot_id: run.pilot_cohort_id, seat, started_at: run.started_at, completed_at: run.completed_at,
    ...state,
    // the answers' correctness and feedback are revealed only for what this learner actually tried
    auto: run.completed_at ? autoScore(lab, state) : null,
    grade: grade ? { rubric_version: grade.rubric_version, scores: grade.scores, total: grade.total, max_total: grade.max_total, feedback: grade.feedback, at: grade.created_at } : null,
    completion: completion ? { issued_at: completion.issued_at, revoked: Boolean(completion.revoked_at), rubric_version: completion.rubric_version, record_sha256: completion.record_sha256 } : null,
    shares,
  };
}
async function labGet(request, env, options, lab) {
  const user = await maybeUser(request, env, options);
  const out = { ok: true, lab: publicLab(lab), signed_in: Boolean(user), me: null };
  if (user) {
    const run = await latestRun(env, user, lab);
    out.me = { run: await runView(env, lab, run), assignments: await myAssignments(env, user, lab) };
  }
  return out;
}
/* The run a learner is acting on: their open run, still within an active seat when it belongs to a pilot. */
async function activeRun(request, env, options, lab, body) {
  const user = await signedIn(request, env, options);
  const pilotId = body.pilot_id ? uuid(body.pilot_id, 'pilot_id') : null;
  const run = await openRun(env, user, lab, pilotId);
  if (!run) throw bad('Check in at Floor 1 first', 409, { state: 'checkin_required' });
  if (run.pilot_cohort_id) {
    const pilot = one(await db(env, `hq_pilot_cohorts?id=eq.${q(run.pilot_cohort_id)}&select=id,cohort_id,status&limit=1`));
    if (!pilot || pilot.status === 'cancelled' || !(await holdsSeat(env, pilot, user.id))) {
      throw bad('Your seat in this pilot was revoked', 403, { state: 'denied', reason: 'revoked' });
    }
  }
  return { user, run };
}
async function append(env, run, user, event) {
  return one(await db(env, 'learning_evidence_events', {
    method: 'POST', prefer: 'return=representation',
    body: { session_id: run.session_id, user_id: user.id, seq: 1, event_hash: '0'.repeat(64), actor_role: 'learner', ...event },
  }));
}
async function checkin(request, env, options, lab) {
  const user = await signedIn(request, env, options);
  const body = await readJson(request);
  if (body.synthetic_ack !== true) throw bad('Confirm you understand this lab uses a fictional machine and fictional data', 400, { state: 'synthetic_ack_required' });
  const pilotId = body.pilot_id ? uuid(body.pilot_id, 'pilot_id') : null;
  if (pilotId) {
    const pilot = one(await db(env, `hq_pilot_cohorts?id=eq.${q(pilotId)}&select=id,cohort_id,lab_id,status&limit=1`));
    if (!pilot || pilot.lab_id !== lab.lab_id || ['cancelled', 'complete'].includes(pilot.status) || !(await holdsSeat(env, pilot, user.id))) {
      throw bad('You do not hold a seat in that pilot', 403, { state: 'denied', reason: 'not_assigned', account_id: user.id });
    }
  }
  const existing = await openRun(env, user, lab, pilotId);
  if (existing) return { ok: true, resumed: true, session_id: existing.session_id };
  const source = cleanSource(body.source);
  const session = one(await db(env, 'learning_lab_sessions', {
    method: 'POST', prefer: 'return=representation',
    body: { user_id: user.id, pack_id: lab.pack_id, pack_version: lab.version, scenario_id: lab.scenario_id, mode: 'SIMULATION', execution_target: 'SANDBOX' },
  }));
  await db(env, 'hq_lab_runs', { method: 'POST', body: { session_id: session.id, user_id: user.id, lab_id: lab.lab_id, lab_version: lab.version, pilot_cohort_id: pilotId, source } });
  await append(env, { session_id: session.id }, user, { event_type: 'start', action_id: ACTION.checkin, status: 'info', payload: { lab: lab.lab_id, version: lab.version, synthetic: true, pilot: Boolean(pilotId) } });
  await recordFunnel(env, 'hq_lab_start', session.id, source);
  const audited = await audit(env, user, 'hq.lab.checked_in', 'hq_lab_run', session.id, { lab: lab.lab_id, pilot_id: pilotId });
  return { ok: true, resumed: false, session_id: session.id, audit: audited };
}
async function runCheck(request, env, options, lab) {
  const body = await readJson(request);
  const { user, run } = await activeRun(request, env, options, lab, body);
  const check = lab.checks.find((c) => c.check_id === body.check_id);
  if (!check) throw bad('There is no such check');
  const state = stateFrom(lab, await evidence(env, run.session_id));
  if (!state.checks.some((c) => c.check_id === check.check_id)) {
    await append(env, run, user, { event_type: 'inspect', action_id: ACTION.check, status: 'info', payload: { check_id: check.check_id } });
  }
  return { ok: true, check: { check_id: check.check_id, label: check.label, result: check.result } };
}
async function diagnose(request, env, options, lab) {
  const body = await readJson(request);
  const { user, run } = await activeRun(request, env, options, lab, body);
  const pick = lab.diagnoses.find((d) => d.diagnosis_id === body.diagnosis_id);
  if (!pick) throw bad('There is no such diagnosis');
  const state = stateFrom(lab, await evidence(env, run.session_id));
  if (!state.checks.length) throw bad('Run at least one check before you diagnose', 409, { state: 'evidence_required' });
  if (state.diagnosed) throw bad('You already named the fault; choose a fix', 409, { state: 'already_diagnosed' });
  await append(env, run, user, { event_type: 'decision', action_id: ACTION.diagnose, status: pick.correct ? 'success' : 'incorrect', payload: { diagnosis_id: pick.diagnosis_id } });
  return { ok: true, correct: pick.correct, feedback: pick.feedback, attempt: state.diagnoses.length + 1 };
}
async function chooseFix(request, env, options, lab) {
  const body = await readJson(request);
  const { user, run } = await activeRun(request, env, options, lab, body);
  const pick = lab.fixes.find((f) => f.fix_id === body.fix_id);
  if (!pick) throw bad('There is no such fix');
  const state = stateFrom(lab, await evidence(env, run.session_id));
  if (!state.diagnosed) throw bad('Name the fault before you choose a fix', 409, { state: 'diagnosis_required' });
  if (state.fixed) throw bad('You already chose the fix; go to Floor 6 for your report', 409, { state: 'already_fixed' });
  await append(env, run, user, { event_type: 'decision', action_id: ACTION.fix, status: pick.correct ? 'success' : 'incorrect', payload: { fix_id: pick.fix_id } });
  return { ok: true, correct: pick.correct, feedback: pick.feedback, attempt: state.fixes.length + 1 };
}
function reportFrom(lab, run, state, { redacted }) {
  const base = {
    lab: { lab_id: lab.lab_id, version: lab.version, title: lab.title }, synthetic: true, synthetic_notice: FREE_LAB.synthetic_notice,
    machine: { name: lab.machine.name, serial: lab.machine.serial, ticket: lab.machine.ticket },
    symptoms: lab.symptoms,
    checks: state.checks.map((c) => ({ label: c.label, result: c.result })),
    diagnosis: state.diagnoses.filter((d) => d.correct).map((d) => d.label)[0] || null,
    diagnosis_attempts: state.diagnoses.length,
    fix: state.fixes.filter((f) => f.correct).map((f) => f.label)[0] || null,
    fix_attempts: state.fixes.length,
    auto: autoScore(lab, state),
    completed_on: state.finished_at ? String(state.finished_at).slice(0, 10) : null,
  };
  if (redacted) return { ...base, redacted: true };
  return {
    ...base, redacted: false, session_id: run.session_id,
    timeline: [
      ...state.checks.map((c) => ({ at: c.at, what: `Check: ${c.label}` })),
      ...state.diagnoses.map((d) => ({ at: d.at, what: `Diagnosis: ${d.label} (${d.correct ? 'correct' : 'not correct'})` })),
      ...state.fixes.map((f) => ({ at: f.at, what: `Fix: ${f.label} (${f.correct ? 'correct' : 'not correct'})` })),
    ].sort((a, b) => String(a.at).localeCompare(String(b.at))),
    started_at: run.started_at, finished_at: state.finished_at,
  };
}
async function finish(request, env, options, lab) {
  const body = await readJson(request);
  const { user, run } = await activeRun(request, env, options, lab, body);
  const state = stateFrom(lab, await evidence(env, run.session_id));
  if (!state.diagnosed || !state.fixed) throw bad('Name the fault and choose a fix on Floor 5 first', 409, { state: 'incomplete' });
  const auto = autoScore(lab, state);
  const done = await append(env, run, user, { event_type: 'complete', action_id: ACTION.report, status: 'success', payload: { auto_total: auto.total, rubric_version: auto.rubric_version } });
  const session = one(await db(env, `learning_lab_sessions?id=eq.${q(run.session_id)}&select=last_event_hash&limit=1`));
  const now = new Date().toISOString();
  await db(env, `learning_lab_sessions?id=eq.${q(run.session_id)}&outcome=eq.in_progress`, { method: 'PATCH', body: { outcome: 'completed', ended_at: now, evidence_bundle_sha256: session?.last_event_hash || done?.event_hash || null } });
  await db(env, `hq_lab_runs?session_id=eq.${q(run.session_id)}&completed_at=is.null`, { method: 'PATCH', body: { completed_at: now, auto_scores: auto.scores, auto_total: auto.total } });
  await recordFunnel(env, 'hq_lab_complete', run.session_id, run.source);
  const audited = await audit(env, user, 'hq.lab.completed', 'hq_lab_run', run.session_id, { lab: lab.lab_id, pilot_id: run.pilot_cohort_id, auto_total: auto.total });
  const finished = await evidence(env, run.session_id);
  return { ok: true, report: reportFrom(lab, { ...run, completed_at: now }, stateFrom(lab, finished), { redacted: false }), audit: audited };
}
async function myFinishedRun(request, env, options, lab, sessionId) {
  const user = await signedIn(request, env, options);
  const filter = sessionId ? `&session_id=eq.${q(uuid(sessionId, 'session'))}` : '';
  const run = one(await db(env, `hq_lab_runs?user_id=eq.${q(user.id)}&lab_id=eq.${q(lab.lab_id)}&completed_at=not.is.null${filter}&select=*&order=completed_at.desc&limit=1`));
  if (!run) throw bad('There is no finished report yet', 404, { state: 'no_report' });
  return { user, run };
}
async function reportGet(request, env, options, lab, url) {
  const { run } = await myFinishedRun(request, env, options, lab, url.searchParams.get('session'));
  return { ok: true, report: reportFrom(lab, run, stateFrom(lab, await evidence(env, run.session_id)), { redacted: false }) };
}
async function reportExport(request, env, options, lab) {
  const body = await readJson(request);
  const { run } = await myFinishedRun(request, env, options, lab, body.session_id);
  const kind = body.kind === 'share' ? 'share' : 'print';
  const out = await recordFunnel(env, 'hq_report_export', `${run.session_id}:${kind}`, run.source);
  return { ok: true, counted: out.recorded };
}
async function shareCreate(request, env, options, lab) {
  const body = await readJson(request);
  const { user, run } = await myFinishedRun(request, env, options, lab, body.session_id);
  const live = (await db(env, `hq_lab_report_shares?session_id=eq.${q(run.session_id)}&revoked_at=is.null&select=id&limit=11`)) || [];
  if (live.length >= 10) throw bad('Revoke an older link before making another', 409, { state: 'too_many_links' });
  const token = secret();
  const row = one(await db(env, 'hq_lab_report_shares', { method: 'POST', prefer: 'return=representation', body: { session_id: run.session_id, user_id: user.id, token_sha256: await sha256Hex(token) } }));
  await recordFunnel(env, 'hq_report_export', `${run.session_id}:share`, run.source);
  const audited = await audit(env, user, 'hq.lab.report_shared', 'hq_lab_run', run.session_id, { share_id: row?.id });
  return { ok: true, share: { id: row?.id, secret: token, path: `/hq/station.html?lab=${lab.lab_id}#share=${token}` }, audit: audited };
}
async function shareRevoke(request, env, options, lab, shareId) {
  const user = await signedIn(request, env, options);
  const row = one(await db(env, `hq_lab_report_shares?id=eq.${q(uuid(shareId, 'share id'))}&user_id=eq.${q(user.id)}&select=id,session_id,revoked_at&limit=1`));
  if (!row) throw bad('No such link', 404);
  if (!row.revoked_at) await db(env, `hq_lab_report_shares?id=eq.${q(row.id)}&revoked_at=is.null`, { method: 'PATCH', body: { revoked_at: new Date().toISOString() } });
  const audited = await audit(env, user, 'hq.lab.report_share_revoked', 'hq_lab_run', row.session_id, { share_id: row.id });
  return { ok: true, revoked: true, audit: audited };
}
async function sharedGet(env, token) {
  if (!SECRET.test(token)) throw bad('This link is not valid', 404, { state: 'unknown' });
  const share = one(await db(env, `hq_lab_report_shares?token_sha256=eq.${await sha256Hex(token)}&select=session_id,revoked_at&limit=1`));
  if (!share || share.revoked_at) throw bad('This link was revoked or never existed', 404, { state: 'revoked_or_unknown' });
  const run = one(await db(env, `hq_lab_runs?session_id=eq.${q(share.session_id)}&completed_at=not.is.null&select=session_id,lab_id,started_at,completed_at&limit=1`));
  const lab = run && LABS.get(run.lab_id);
  if (!lab) throw bad('This link was revoked or never existed', 404, { state: 'revoked_or_unknown' });
  return { ok: true, report: reportFrom(lab, run, stateFrom(lab, await evidence(env, run.session_id)), { redacted: true }) };
}

/* ---------- funnel ---------- */
async function tourView(request, env) {
  const body = await readJson(request);
  if (privacySignal(request)) return { ok: true, counted: false, reason: 'privacy_signal' };
  const visit = String(body.visit || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(visit)) throw bad('visit must be a random id for this browser visit');
  const out = await recordFunnel(env, 'hq_tour_view', visit, body.source);
  return { ok: true, counted: out.recorded };
}
export function funnelSummary(rows) {
  const by = new Map();
  for (const r of rows || []) {
    if (!FUNNEL_STAGES.includes(r.name)) continue;
    const src = cleanSource(r.props?.source);
    if (!by.has(src)) by.set(src, Object.fromEntries(FUNNEL_STAGES.map((s) => [s, 0])));
    by.get(src)[r.name] += 1;
  }
  const rate = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const sources = [...by.entries()].map(([source, c]) => ({
    source, counts: c,
    conversion: {
      tour_to_lab_start: rate(c.hq_lab_start, c.hq_tour_view),
      lab_start_to_complete: rate(c.hq_lab_complete, c.hq_lab_start),
      complete_to_export: rate(c.hq_report_export, c.hq_lab_complete),
      tour_to_pilot_inquiry: rate(c.hq_pilot_inquiry, c.hq_tour_view),
    },
  })).sort((a, b) => b.counts.hq_tour_view - a.counts.hq_tour_view || a.source.localeCompare(b.source));
  const totals = Object.fromEntries(FUNNEL_STAGES.map((s) => [s, sources.reduce((n, x) => n + x.counts[s], 0)]));
  return { stages: FUNNEL_STAGES, totals, sources, note: 'Counts of distinct funnel facts (one per visit, run, export kind or request). Not people, not revenue.' };
}
async function adminFunnel(env) {
  const rows = (await db(env, 'events?props->>funnel=eq.hq&select=name,props&limit=100000')) || [];
  return { ok: true, funnel: funnelSummary(rows) };
}

/* ---------- pilots: partner side ---------- */
async function settings(env) {
  return one(await db(env, 'hq_pilot_settings?id=eq.true&select=*&limit=1')) || { price_per_seat_cents: null, currency: 'usd', seat_min: 1, seat_max: 30, checkout_enabled: false, live_charges_enabled: false };
}
async function pilotTerms(env) {
  const s = await settings(env);
  return { ok: true, terms: { seat_min: s.seat_min, seat_max: s.seat_max, currency: s.currency, price_per_seat_cents: s.price_per_seat_cents, priced: s.price_per_seat_cents != null, checkout_enabled: s.checkout_enabled } };
}
async function pilotRequest(request, env, options) {
  const body = await readJson(request);
  if (body.website) return { ok: true, received: true }; // honeypot: a bot filled the hidden field; nothing is stored
  const s = await settings(env);
  const orgType = String(body.org_type || '');
  if (!ORG_TYPES.has(orgType)) throw bad('Choose school, workforce program, repair shop or other');
  const email = text(body.contact_email, 'contact email', 6, 254).toLowerCase();
  if (!EMAIL.test(email)) throw bad('Enter a valid contact email');
  const seats = Number(body.seat_count);
  if (!Number.isInteger(seats) || seats < s.seat_min || seats > s.seat_max) throw bad(`Seat count must be between ${s.seat_min} and ${s.seat_max}`, 400, { state: 'seat_limits', seat_min: s.seat_min, seat_max: s.seat_max });
  const phone = body.contact_phone ? text(body.contact_phone, 'phone', 7, 32) : null;
  if (phone && !/^[0-9 +().-]{7,32}$/.test(phone)) throw bad('Enter the phone number with digits only');
  const start = body.preferred_start ? String(body.preferred_start) : null;
  if (start && !DATE.test(start)) throw bad('preferred_start must be a date (YYYY-MM-DD)');
  const row = {
    org_name: text(body.org_name, 'organization', 2, 160), org_type: orgType,
    contact_name: text(body.contact_name, 'contact name', 2, 120), contact_email: email, contact_phone: phone,
    seat_count: seats, preferred_start: start,
    schedule_notes: body.schedule_notes ? text(body.schedule_notes, 'schedule notes', 1, 1000) : null,
    equipment_loan_interest: body.equipment_loan_interest === true,
    equipment_notes: body.equipment_notes ? text(body.equipment_notes, 'equipment notes', 1, 1000) : null,
    source: cleanSource(body.source),
  };
  /* the same contact sending the same organization twice in ten minutes is one request */
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const recent = one(await db(env, `hq_pilot_requests?contact_email=eq.${q(email)}&created_at=gte.${q(since)}&select=id,org_name&order=created_at.desc&limit=1`));
  if (recent && recent.org_name.toLowerCase() === row.org_name.toLowerCase()) return { ok: true, request_id: recent.id, duplicate: true };
  const user = await maybeUser(request, env, options);
  const created = one(await db(env, 'hq_pilot_requests', { method: 'POST', prefer: 'return=representation', body: { ...row, requester_user_id: user?.id || null } }));
  /* the CRM keeps the contact; the house org owns it; nobody is emailed from here */
  let leadId = null;
  try {
    const org = one(await db(env, 'orgs?slug=eq.mccluster&select=id&limit=1'));
    const lead = one(await db(env, 'leads', { method: 'POST', prefer: 'return=representation', body: { name: row.contact_name, email, want: PILOT_OFFERING, note: `${row.org_name} (${orgType.replace(/_/g, ' ')}), ${seats} seats. HQ pilot request ${created.id}.`, page: '/hq/', source: row.source, status: 'new', org_id: org?.id || null } }));
    leadId = lead?.id || null;
    if (leadId) await db(env, `hq_pilot_requests?id=eq.${q(created.id)}`, { method: 'PATCH', body: { lead_id: leadId } });
  } catch { leadId = null; }
  await recordFunnel(env, 'hq_pilot_inquiry', created.id, row.source);
  const audited = await audit(env, user, 'hq.pilot.requested', 'hq_pilot_request', created.id, { org_type: orgType, seats, equipment_loan_interest: row.equipment_loan_interest, source: row.source, lead_recorded: Boolean(leadId) });
  return { ok: true, request_id: created.id, status: 'inquiry', lead_recorded: Boolean(leadId), audit: audited };
}
async function quoteBySecret(env, token) {
  if (!SECRET.test(token)) throw bad('This quote link is not valid', 404, { state: 'unknown' });
  const row = one(await db(env, `hq_pilot_requests?quote_token_sha256=eq.${await sha256Hex(token)}&select=*&limit=1`));
  if (!row) throw bad('This quote link was replaced or never existed', 404, { state: 'unknown' });
  return row;
}
function quoteView(row, s, checkoutBlock) {
  return {
    request_id: row.id, org_name: row.org_name, status: row.status,
    seats: row.quote_seat_count, total_cents: row.quote_total_cents, currency: row.quote_currency, note: row.quote_note,
    quoted_at: row.quoted_at, accepted_at: row.accepted_at, scheduled_at: row.scheduled_at,
    payment: { status: row.payment_status, test_mode: row.payment_livemode === false, paid_at: row.paid_at },
    checkout: { available: !checkoutBlock, blocked_by: checkoutBlock },
  };
}
function stripeMode(env) {
  const key = String(env.STRIPE_SECRET_KEY || '');
  if (!key) return null;
  return /^(sk|rk)_test_/.test(key) ? 'test' : /^(sk|rk)_live_/.test(key) ? 'live' : 'unknown';
}
/* Exactly what stands between this quote and a Checkout Session, or null when nothing does. */
export function checkoutBlock(row, s, env) {
  if (row.payment_status === 'paid') return 'already_paid';
  if (row.status !== 'accepted' && row.status !== 'scheduled') return 'quote_not_accepted';
  if (s.price_per_seat_cents == null) return 'no_price_configured';
  if (!s.checkout_enabled) return 'checkout_disabled_by_owner';
  const mode = stripeMode(env);
  if (!mode) return 'stripe_not_configured';
  if (mode === 'unknown') return 'stripe_key_unrecognized';
  if (mode === 'live' && !s.live_charges_enabled) return 'live_charges_off';
  return null;
}
async function refreshPayment(env, row) {
  if (row.payment_status !== 'checkout_open' || !row.checkout_session_id || !stripeMode(env)) return row;
  try {
    const session = await stripeRequest(env, `checkout/sessions/${row.checkout_session_id}`, {}, { method: 'GET' });
    if (session?.payment_status === 'paid' && session?.metadata?.hq_pilot_request_id === row.id) {
      const now = new Date().toISOString();
      await db(env, `hq_pilot_requests?id=eq.${q(row.id)}&payment_status=eq.checkout_open`, { method: 'PATCH', body: { payment_status: 'paid', paid_at: now, payment_livemode: session.livemode === true } });
      await audit(env, null, 'hq.pilot.paid', 'hq_pilot_request', row.id, { livemode: session.livemode === true, verified: 'stripe_checkout_session' });
      return { ...row, payment_status: 'paid', paid_at: now, payment_livemode: session.livemode === true };
    }
  } catch { /* Stripe unreachable: the state stays as recorded and the page says so */ }
  return row;
}
async function quoteGet(env, token) {
  const s = await settings(env);
  const row = await refreshPayment(env, await quoteBySecret(env, token));
  return { ok: true, quote: quoteView(row, s, checkoutBlock(row, s, env)) };
}
async function quoteAccept(env, token) {
  const row = await quoteBySecret(env, token);
  if (row.status === 'accepted' || row.status === 'scheduled') return { ok: true, status: row.status, already: true };
  if (row.status !== 'quoted') throw bad('This quote can no longer be accepted', 409, { state: row.status });
  await db(env, `hq_pilot_requests?id=eq.${q(row.id)}&status=eq.quoted`, { method: 'PATCH', body: { status: 'accepted', accepted_at: new Date().toISOString() } });
  const audited = await audit(env, null, 'hq.pilot.quote_accepted', 'hq_pilot_request', row.id, { via: 'quote_link' });
  return { ok: true, status: 'accepted', audit: audited };
}
async function quoteCheckout(request, env, token) {
  const s = await settings(env);
  const row = await refreshPayment(env, await quoteBySecret(env, token));
  const block = checkoutBlock(row, s, env);
  if (block) throw bad('Checkout is not available for this quote', 409, { state: 'checkout_blocked', blocked_by: block });
  const site = returnOrigin(request.headers.get('origin'));
  const metadata = { offering: PILOT_OFFERING, payment_account_reference: 'mccluster-primary', hq_pilot_request_id: row.id };
  const session = await stripeRequest(env, 'checkout/sessions', {
    mode: 'payment',
    'payment_method_types': ['card'],
    line_items: [{ quantity: 1, price_data: { currency: row.quote_currency, unit_amount: row.quote_total_cents, product_data: { name: `Equity Uprise HQ cohort pilot · ${row.quote_seat_count} seats` } } }],
    metadata, payment_intent_data: { metadata },
    success_url: `${site}/hq/index.html?checkout=done#pilot`,
    cancel_url: `${site}/hq/index.html?checkout=cancelled#pilot`,
  }, { idempotencyKey: `hq-pilot:${row.id}:${row.quote_token_sha256.slice(0, 16)}` });
  if (!session?.id || !session?.url) throw bad('Stripe did not return a checkout', 502);
  await db(env, `hq_pilot_requests?id=eq.${q(row.id)}`, { method: 'PATCH', body: { payment_status: 'checkout_open', checkout_session_id: session.id } });
  const audited = await audit(env, null, 'hq.pilot.checkout_opened', 'hq_pilot_request', row.id, { livemode: session.livemode === true });
  return { ok: true, url: session.url, test_mode: session.livemode === false, audit: audited };
}

/* ---------- pilots: owner side ---------- */
async function adminPilots(env) {
  const [s, requests, pilots] = await Promise.all([
    settings(env),
    db(env, 'hq_pilot_requests?select=id,org_name,org_type,contact_name,contact_email,contact_phone,seat_count,preferred_start,schedule_notes,equipment_loan_interest,equipment_notes,source,status,quote_seat_count,quote_total_cents,quote_currency,quote_note,quoted_at,accepted_at,scheduled_at,pilot_cohort_id,payment_status,payment_livemode,paid_at,lead_id,created_at&order=created_at.desc&limit=200'),
    db(env, 'hq_pilot_cohorts?select=*&order=created_at.desc&limit=100'),
  ]);
  const cohortIds = (pilots || []).map((p) => p.cohort_id);
  const seats = cohortIds.length ? ((await db(env, `action_cohort_members?cohort_id=in.(${cohortIds.map(q).join(',')})&select=cohort_id,m_uid,joined_at&limit=5000`)) || []) : [];
  const links = seats.length ? ((await db(env, `m_auth_user_links?m_uid=in.(${[...new Set(seats.map((x) => x.m_uid))].map(q).join(',')})&select=auth_user_id,m_uid&limit=5000`)) || []) : [];
  const orgs = (pilots || []).length ? ((await db(env, `orgs?id=in.(${pilots.map((p) => q(p.org_id)).join(',')})&select=id,name,slug`)) || []) : [];
  return {
    ok: true, settings: s, stripe_mode: stripeMode(env), requests,
    pilots: (pilots || []).map((p) => ({
      ...p, org_name: orgs.find((o) => o.id === p.org_id)?.name || null,
      seats: seats.filter((x) => x.cohort_id === p.cohort_id).map((x) => ({ user_id: links.find((l) => l.m_uid === x.m_uid)?.auth_user_id || null, joined_at: x.joined_at })),
    })),
  };
}
async function adminSettings(request, env, owner) {
  const body = await readJson(request);
  const cur = await settings(env);
  const price = body.price_per_seat_cents === null || body.price_per_seat_cents === '' ? null : body.price_per_seat_cents === undefined ? cur.price_per_seat_cents : Number(body.price_per_seat_cents);
  if (price !== null && !(Number.isInteger(price) && price >= 100 && price <= 10000000)) throw bad('Price per seat must be whole cents between 100 and 10,000,000, or empty');
  const seatMin = body.seat_min === undefined ? cur.seat_min : Number(body.seat_min);
  const seatMax = body.seat_max === undefined ? cur.seat_max : Number(body.seat_max);
  if (!Number.isInteger(seatMin) || !Number.isInteger(seatMax) || seatMin < 1 || seatMax > 1000 || seatMin > seatMax) throw bad('Seat limits must be whole numbers, 1 to 1000, minimum ≤ maximum');
  const checkoutEnabled = body.checkout_enabled === undefined ? cur.checkout_enabled : body.checkout_enabled === true;
  const liveEnabled = body.live_charges_enabled === undefined ? cur.live_charges_enabled : body.live_charges_enabled === true;
  if (checkoutEnabled && price === null) throw bad('Set a price per seat before switching checkout on', 409, { state: 'price_required' });
  const currency = body.currency ? String(body.currency).toLowerCase() : cur.currency;
  if (!/^[a-z]{3}$/.test(currency)) throw bad('Currency must be a three-letter code');
  const row = { id: true, price_per_seat_cents: price, currency, seat_min: seatMin, seat_max: seatMax, checkout_enabled: checkoutEnabled, live_charges_enabled: liveEnabled, updated_by: owner.id, updated_at: new Date().toISOString() };
  await db(env, 'hq_pilot_settings?on_conflict=id', { method: 'POST', prefer: 'resolution=merge-duplicates', body: row });
  const audited = await audit(env, owner, 'hq.pilot.settings_changed', 'hq_pilot_settings', 'pilot', { price_per_seat_cents: price, currency, seat_min: seatMin, seat_max: seatMax, checkout_enabled: checkoutEnabled, live_charges_enabled: liveEnabled });
  return { ok: true, settings: row, audit: audited };
}
async function requestRow(env, id) {
  const row = one(await db(env, `hq_pilot_requests?id=eq.${q(uuid(id, 'request id'))}&select=*&limit=1`));
  if (!row) throw bad('No such request', 404);
  return row;
}
async function adminQuote(request, env, owner, id) {
  const body = await readJson(request);
  const row = await requestRow(env, id);
  if (!['inquiry', 'quoted'].includes(row.status)) throw bad(`A ${row.status} request cannot be quoted again`, 409, { state: row.status });
  const s = await settings(env);
  const seats = body.seat_count === undefined ? row.seat_count : Number(body.seat_count);
  if (!Number.isInteger(seats) || seats < s.seat_min || seats > s.seat_max) throw bad(`Seats must be between ${s.seat_min} and ${s.seat_max}`, 400, { state: 'seat_limits' });
  let total = body.total_cents === undefined || body.total_cents === null || body.total_cents === '' ? null : Number(body.total_cents);
  if (total === null) {
    if (s.price_per_seat_cents == null) throw bad('No price per seat is configured; type the quote total', 409, { state: 'price_required' });
    total = s.price_per_seat_cents * seats;
  }
  if (!Number.isInteger(total) || total < 100 || total > 100000000) throw bad('The total must be whole cents between 100 and 100,000,000');
  const token = secret();
  await db(env, `hq_pilot_requests?id=eq.${q(row.id)}&status=in.(inquiry,quoted)`, {
    method: 'PATCH',
    body: { status: 'quoted', quote_seat_count: seats, quote_total_cents: total, quote_currency: s.currency, quote_note: body.note ? text(body.note, 'note', 1, 1000) : null, quote_token_sha256: await sha256Hex(token), quoted_at: new Date().toISOString(), quoted_by: owner.id },
  });
  const audited = await audit(env, owner, 'hq.pilot.quoted', 'hq_pilot_request', row.id, { seats, total_cents: total, currency: s.currency, requoted: row.status === 'quoted' });
  /* The link is shown once, to the owner, to send themselves. Nothing is sent to the partner from here. */
  return { ok: true, status: 'quoted', quote: { seats, total_cents: total, currency: s.currency }, link: { secret: token, path: `/hq/index.html#quote=${token}` }, audit: audited };
}
async function adminClose(env, owner, id, to) {
  const row = await requestRow(env, id);
  await db(env, `hq_pilot_requests?id=eq.${q(row.id)}`, { method: 'PATCH', body: { status: to } });
  const audited = await audit(env, owner, `hq.pilot.${to}`, 'hq_pilot_request', row.id, { from: row.status });
  return { ok: true, status: to, audit: audited };
}
async function adminSchedule(request, env, owner, id) {
  const body = await readJson(request);
  const row = await requestRow(env, id);
  if (row.status !== 'accepted') throw bad('Only an accepted quote can be scheduled', 409, { state: row.status });
  const lab = labOrRefuse(String(body.lab_id || 'diagnose-bench-07'));
  const starts = body.starts_on ? String(body.starts_on) : null;
  const ends = body.ends_on ? String(body.ends_on) : null;
  if ((starts && !DATE.test(starts)) || (ends && !DATE.test(ends))) throw bad('Dates must be YYYY-MM-DD');
  const facilitator = body.facilitator_user_id ? uuid(body.facilitator_user_id, 'facilitator_user_id') : null;
  const org = one(await db(env, 'orgs', { method: 'POST', prefer: 'return=representation', body: { slug: `hq-pilot-${row.id.slice(0, 8)}`, name: row.org_name, kind: 'business' } }));
  const cohort = one(await db(env, 'action_cohorts', { method: 'POST', prefer: 'return=representation', body: { name: `[HQ PILOT] ${row.org_name}`.slice(0, 160), description: `Equity Uprise HQ cohort pilot for request ${row.id}`, status: 'active' } }));
  const pilot = one(await db(env, 'hq_pilot_cohorts', { method: 'POST', prefer: 'return=representation', body: { request_id: row.id, org_id: org.id, cohort_id: cohort.id, lab_id: lab.lab_id, lab_version: lab.version, seat_limit: row.quote_seat_count, facilitator_user_id: facilitator, starts_on: starts, ends_on: ends, created_by: owner.id } }));
  await db(env, `hq_pilot_requests?id=eq.${q(row.id)}&status=eq.accepted`, { method: 'PATCH', body: { status: 'scheduled', scheduled_at: new Date().toISOString(), pilot_cohort_id: pilot.id } });
  if (row.lead_id) { try { await db(env, `leads?id=eq.${q(row.lead_id)}`, { method: 'PATCH', body: { status: 'booked' } }); } catch { /* the lead is a mirror, never the record */ } }
  const audited = await audit(env, owner, 'hq.pilot.scheduled', 'hq_pilot_cohort', pilot.id, { request_id: row.id, org_id: org.id, cohort_id: cohort.id, seat_limit: row.quote_seat_count, lab: lab.lab_id, facilitator: Boolean(facilitator) });
  return { ok: true, pilot: { id: pilot.id, org_id: org.id, cohort_id: cohort.id, seat_limit: pilot.seat_limit }, audit: audited };
}
async function pilotRow(env, id) {
  const p = one(await db(env, `hq_pilot_cohorts?id=eq.${q(uuid(id, 'pilot id'))}&select=*&limit=1`));
  if (!p) throw bad('No such pilot', 404);
  return p;
}
async function adminSeatGrant(request, env, owner, pilotId) {
  const body = await readJson(request);
  const pilot = await pilotRow(env, pilotId);
  const userId = uuid(body.user_id, 'user_id');
  const r = await db(env, 'rpc/hq_pilot_grant_seat', { method: 'POST', body: { p_pilot: pilot.id, p_user: userId } });
  if (!r?.ok) {
    const why = { seats_full: 'Every seat in this pilot is taken', no_m_account: 'That account has no M Account profile yet', pilot_closed: 'This pilot is closed', no_pilot: 'No such pilot' }[r?.reason] || 'The seat was refused';
    throw bad(why, 409, { state: r?.reason || 'refused' });
  }
  const audited = await audit(env, owner, 'hq.pilot.seat_granted', 'hq_pilot_cohort', pilot.id, { user_id: userId, already: r.already === true });
  return { ok: true, already: r.already === true, audit: audited };
}
async function adminSeatRevoke(env, owner, pilotId, userId) {
  const pilot = await pilotRow(env, pilotId);
  const r = await db(env, 'rpc/hq_pilot_revoke_seat', { method: 'POST', body: { p_pilot: pilot.id, p_user: uuid(userId, 'user id') } });
  if (!r?.ok) throw bad('That account holds no seat in this pilot', 404, { state: r?.reason || 'no_seat' });
  const audited = await audit(env, owner, 'hq.pilot.seat_revoked', 'hq_pilot_cohort', pilot.id, { user_id: userId });
  return { ok: true, audit: audited };
}
async function adminAssign(request, env, owner, pilotId) {
  const body = await readJson(request);
  const pilot = await pilotRow(env, pilotId);
  const patch = {};
  if (body.facilitator_user_id !== undefined) patch.facilitator_user_id = body.facilitator_user_id ? uuid(body.facilitator_user_id, 'facilitator_user_id') : null;
  if (body.lab_id !== undefined) { const lab = labOrRefuse(String(body.lab_id)); patch.lab_id = lab.lab_id; patch.lab_version = lab.version; }
  if (body.status !== undefined) { if (!['scheduled', 'running', 'complete', 'cancelled'].includes(body.status)) throw bad('Unknown pilot status'); patch.status = body.status; }
  if (!Object.keys(patch).length) throw bad('Nothing to change');
  await db(env, `hq_pilot_cohorts?id=eq.${q(pilot.id)}`, { method: 'PATCH', body: patch });
  const audited = await audit(env, owner, 'hq.pilot.assigned', 'hq_pilot_cohort', pilot.id, { facilitator_changed: 'facilitator_user_id' in patch, lab: patch.lab_id || null, status: patch.status || null });
  return { ok: true, audit: audited };
}
async function adminRevokeCompletion(env, owner, id) {
  const row = one(await db(env, `hq_lab_completions?id=eq.${q(uuid(id, 'completion id'))}&select=id,session_id,revoked_at&limit=1`));
  if (!row) throw bad('No such completion record', 404);
  if (!row.revoked_at) await db(env, `hq_lab_completions?id=eq.${q(row.id)}&revoked_at=is.null`, { method: 'PATCH', body: { revoked_at: new Date().toISOString(), revoked_by: owner.id } });
  const audited = await audit(env, owner, 'hq.lab.completion_revoked', 'hq_lab_run', row.session_id, { completion_id: row.id });
  return { ok: true, audit: audited };
}

/* ---------- facilitator ---------- */
async function facilitatorScope(request, env, options) {
  const user = await signedIn(request, env, options);
  const owner = await isHouseOwner(request, env, options);
  const pilots = owner
    ? ((await db(env, 'hq_pilot_cohorts?select=*&order=created_at.desc&limit=100')) || [])
    : ((await db(env, `hq_pilot_cohorts?facilitator_user_id=eq.${q(user.id)}&status=neq.cancelled&select=*&order=created_at.desc&limit=100`)) || []);
  if (!owner && !pilots.length) throw bad('You are not the facilitator of any pilot', 403, { state: 'denied', reason: 'not_facilitator', account_id: user.id });
  return { user, owner, pilots };
}
async function runForReview(request, env, options, sessionId) {
  const scope = await facilitatorScope(request, env, options);
  const run = one(await db(env, `hq_lab_runs?session_id=eq.${q(uuid(sessionId, 'session'))}&select=*&limit=1`));
  /* a facilitator reaches only runs inside their own pilots; anything else answers exactly like a missing run */
  if (!run || (!scope.owner && !scope.pilots.some((p) => p.id === run.pilot_cohort_id))) throw bad('No such run in your pilots', 404);
  const lab = LABS.get(run.lab_id);
  if (!lab) throw bad('This run names a lab that is not bundled', 409);
  return { ...scope, run, lab };
}
async function facilitateList(request, env, options) {
  const { owner, pilots } = await facilitatorScope(request, env, options);
  const ids = pilots.map((p) => p.id);
  const runs = ids.length ? ((await db(env, `hq_lab_runs?pilot_cohort_id=in.(${ids.map(q).join(',')})&select=session_id,user_id,pilot_cohort_id,lab_id,started_at,completed_at,auto_total&order=started_at.desc&limit=1000`)) || []) : [];
  const freeRuns = owner ? ((await db(env, 'hq_lab_runs?pilot_cohort_id=is.null&completed_at=not.is.null&select=session_id,user_id,pilot_cohort_id,lab_id,started_at,completed_at,auto_total&order=completed_at.desc&limit=100')) || []) : [];
  const all = [...runs, ...freeRuns];
  const sessionIds = all.map((r) => r.session_id);
  const grades = sessionIds.length ? ((await db(env, `hq_lab_grades?session_id=in.(${sessionIds.map(q).join(',')})&select=session_id,total,max_total,created_at&order=created_at.desc&limit=2000`)) || []) : [];
  const completions = sessionIds.length ? ((await db(env, `hq_lab_completions?session_id=in.(${sessionIds.map(q).join(',')})&select=id,session_id,issued_at,revoked_at&limit=2000`)) || []) : [];
  const orgs = pilots.length ? ((await db(env, `orgs?id=in.(${pilots.map((p) => q(p.org_id)).join(',')})&select=id,name`)) || []) : [];
  const seatCounts = {};
  for (const p of pilots) seatCounts[p.id] = ((await db(env, `action_cohort_members?cohort_id=eq.${q(p.cohort_id)}&select=m_uid&limit=1000`)) || []).length;
  const row = (r) => ({
    session_id: r.session_id, learner: shortRef(r.user_id), pilot_id: r.pilot_cohort_id, started_at: r.started_at, completed_at: r.completed_at, auto_total: r.auto_total,
    grade: grades.find((g) => g.session_id === r.session_id) || null,
    completion: completions.find((c) => c.session_id === r.session_id) || null,
  });
  return {
    ok: true, owner,
    pilots: pilots.map((p) => ({ id: p.id, org_name: orgs.find((o) => o.id === p.org_id)?.name || null, lab_id: p.lab_id, lab_version: p.lab_version, seat_limit: p.seat_limit, seats_taken: seatCounts[p.id], status: p.status, starts_on: p.starts_on, ends_on: p.ends_on, runs: runs.filter((r) => r.pilot_cohort_id === p.id).map(row) })),
    free_runs: freeRuns.map(row),
  };
}
async function facilitateRun(request, env, options, sessionId) {
  const { run, lab } = await runForReview(request, env, options, sessionId);
  const events = await evidence(env, run.session_id);
  const state = stateFrom(lab, events);
  const grades = (await db(env, `hq_lab_grades?session_id=eq.${q(run.session_id)}&select=id,rubric_id,rubric_version,scores,total,max_total,feedback,created_at&order=created_at.desc&limit=20`)) || [];
  const completion = one(await db(env, `hq_lab_completions?session_id=eq.${q(run.session_id)}&select=id,issued_at,revoked_at,record_sha256&limit=1`));
  return {
    ok: true,
    run: { session_id: run.session_id, learner: shortRef(run.user_id), pilot_id: run.pilot_cohort_id, started_at: run.started_at, completed_at: run.completed_at },
    evidence: events.map((e) => ({ seq: e.seq, at: e.occurred_at, type: e.event_type, action: e.action_id, status: e.status, detail: e.payload?.check_id || e.payload?.diagnosis_id || e.payload?.fix_id || null, hash: e.event_hash })),
    state: { checks: state.checks.map((c) => ({ label: c.label, relevant: c.relevant })), diagnoses: state.diagnoses.map((d) => ({ label: d.label, correct: d.correct })), fixes: state.fixes.map((f) => ({ label: f.label, correct: f.correct })) },
    rubric: lab.rubric, auto: autoScore(lab, state), grades, completion,
  };
}
async function facilitateGrade(request, env, options, sessionId) {
  const { user, run, lab } = await runForReview(request, env, options, sessionId);
  if (!run.completed_at) throw bad('The learner has not finished this run', 409, { state: 'not_finished' });
  const body = await readJson(request);
  const scores = {};
  for (const c of lab.rubric.criteria) {
    const v = Number(body.scores?.[c.criterion_id]);
    if (!lab.rubric.levels.includes(v)) throw bad(`Score ${c.label} as ${lab.rubric.levels.join(', ')}`);
    scores[c.criterion_id] = v;
  }
  const total = Object.values(scores).reduce((a, b) => a + b, 0);
  const max = lab.rubric.criteria.length * Math.max(...lab.rubric.levels);
  const grade = one(await db(env, 'hq_lab_grades', { method: 'POST', prefer: 'return=representation', body: { session_id: run.session_id, pilot_cohort_id: run.pilot_cohort_id, rubric_id: lab.rubric.rubric_id, rubric_version: lab.rubric.version, scores, total, max_total: max, feedback: text(body.feedback, 'feedback', 3, 4000), grader_user_id: user.id } }));
  const audited = await audit(env, user, 'hq.lab.graded', 'hq_lab_run', run.session_id, { grade_id: grade?.id, total, max_total: max, rubric_version: lab.rubric.version });
  return { ok: true, grade: { id: grade?.id, total, max_total: max }, audit: audited };
}
async function facilitateComplete(request, env, options, sessionId) {
  const { user, run, lab } = await runForReview(request, env, options, sessionId);
  const grade = one(await db(env, `hq_lab_grades?session_id=eq.${q(run.session_id)}&select=*&order=created_at.desc&limit=1`));
  if (!grade) throw bad('Grade the run before issuing a completion record', 409, { state: 'grade_required' });
  if (grade.total < lab.rubric.completion_threshold) throw bad(`The latest grade (${grade.total}) is below the completion threshold (${lab.rubric.completion_threshold})`, 409, { state: 'below_threshold' });
  const existing = one(await db(env, `hq_lab_completions?session_id=eq.${q(run.session_id)}&select=id,revoked_at&limit=1`));
  if (existing) throw bad(existing.revoked_at ? 'This run\'s completion record was revoked' : 'This run already has a completion record', 409, { state: 'exists' });
  const session = one(await db(env, `learning_lab_sessions?id=eq.${q(run.session_id)}&select=evidence_bundle_sha256&limit=1`));
  const record = { lab: lab.lab_id, lab_version: run.lab_version, rubric: lab.rubric.rubric_id, rubric_version: grade.rubric_version, grade: grade.id, total: grade.total, max_total: grade.max_total, evidence: session?.evidence_bundle_sha256 || null, learner: run.user_id };
  const row = one(await db(env, 'hq_lab_completions', { method: 'POST', prefer: 'return=representation', body: { session_id: run.session_id, user_id: run.user_id, pilot_cohort_id: run.pilot_cohort_id, grade_id: grade.id, lab_id: lab.lab_id, lab_version: run.lab_version, rubric_version: grade.rubric_version, record_sha256: await sha256Hex(JSON.stringify(record)), issued_by: user.id } }));
  const audited = await audit(env, user, 'hq.lab.completion_issued', 'hq_lab_run', run.session_id, { completion_id: row?.id, grade_id: grade.id });
  return { ok: true, completion: { id: row?.id, issued_at: row?.issued_at, internal_record: true }, audit: audited };
}

/* ---------- routing (called from stations.js for /v1/hq/{lab,funnel,pilot,facilitate} and admin pilot routes) ---------- */
export function ownsPath(rest) {
  return ['lab', 'funnel', 'pilot', 'facilitate'].includes(rest[0])
    || (rest[0] === 'admin' && ['pilots', 'pilot', 'funnel', 'completions'].includes(rest[1]));
}
function only(m, want) { if (m !== want) throw bad('Method not allowed', 405); }
export async function routeFunnel(request, env, options, rest, url) {
  const m = request.method;
  if (rest[0] === 'lab') {
    if (rest[1] === 'shared' && rest.length === 3) { only(m, 'GET'); return { body: await sharedGet(env, rest[2]), cache: 'private, no-store' }; }
    const lab = labOrRefuse(rest[1] || '');
    const a = rest.slice(2);
    if (!a.length) { only(m, 'GET'); return { body: await labGet(request, env, options, lab) }; }
    if (a[0] === 'report' && a.length === 1) {
      if (m === 'GET') return { body: await reportGet(request, env, options, lab, url) };
      only(m, 'POST'); return { body: await finish(request, env, options, lab) };
    }
    only(m, 'POST');
    if (a.length === 1 && a[0] === 'checkin') return { body: await checkin(request, env, options, lab) };
    if (a.length === 1 && a[0] === 'check') return { body: await runCheck(request, env, options, lab) };
    if (a.length === 1 && a[0] === 'diagnose') return { body: await diagnose(request, env, options, lab) };
    if (a.length === 1 && a[0] === 'fix') return { body: await chooseFix(request, env, options, lab) };
    if (a.length === 2 && a[0] === 'report' && a[1] === 'export') return { body: await reportExport(request, env, options, lab) };
    if (a.length === 2 && a[0] === 'report' && a[1] === 'share') return { body: await shareCreate(request, env, options, lab) };
    if (a.length === 4 && a[0] === 'report' && a[1] === 'share' && a[3] === 'revoke') return { body: await shareRevoke(request, env, options, lab, a[2]) };
    throw bad('This lab has no such action', 404);
  }
  if (rest[0] === 'funnel' && rest[1] === 'tour' && rest.length === 2) { only(m, 'POST'); return { body: await tourView(request, env) }; }
  if (rest[0] === 'pilot') {
    if (rest[1] === 'terms' && rest.length === 2) { only(m, 'GET'); return { body: await pilotTerms(env) }; }
    if (rest[1] === 'requests' && rest.length === 2) { only(m, 'POST'); return { body: await pilotRequest(request, env, options) }; }
    if (rest[1] === 'quote' && rest.length === 3) { only(m, 'GET'); return { body: await quoteGet(env, rest[2]) }; }
    if (rest[1] === 'quote' && rest.length === 4 && rest[3] === 'accept') { only(m, 'POST'); return { body: await quoteAccept(env, rest[2]) }; }
    if (rest[1] === 'quote' && rest.length === 4 && rest[3] === 'checkout') { only(m, 'POST'); return { body: await quoteCheckout(request, env, rest[2]) }; }
    throw bad('HQ route not found', 404);
  }
  if (rest[0] === 'facilitate') {
    if (rest.length === 1) { only(m, 'GET'); return { body: await facilitateList(request, env, options) }; }
    if (rest[1] === 'runs' && rest.length === 3) { only(m, 'GET'); return { body: await facilitateRun(request, env, options, rest[2]) }; }
    if (rest[1] === 'runs' && rest.length === 4 && rest[3] === 'grade') { only(m, 'POST'); return { body: await facilitateGrade(request, env, options, rest[2]) }; }
    if (rest[1] === 'runs' && rest.length === 4 && rest[3] === 'complete') { only(m, 'POST'); return { body: await facilitateComplete(request, env, options, rest[2]) }; }
    throw bad('HQ route not found', 404);
  }
  /* admin: the house owner, nothing else */
  const owner = await options.requireHouseOwner(request, env);
  if (rest[1] === 'pilots' && rest.length === 2) { only(m, 'GET'); return { body: await adminPilots(env) }; }
  if (rest[1] === 'funnel' && rest.length === 2) { only(m, 'GET'); return { body: await adminFunnel(env) }; }
  only(m, 'POST');
  if (rest[1] === 'pilot' && rest[2] === 'settings' && rest.length === 3) return { body: await adminSettings(request, env, owner) };
  if (rest[1] === 'pilot' && rest[2] === 'requests' && rest.length === 5) {
    if (rest[4] === 'quote') return { body: await adminQuote(request, env, owner, rest[3]) };
    if (rest[4] === 'decline') return { body: await adminClose(env, owner, rest[3], 'declined') };
    if (rest[4] === 'cancel') return { body: await adminClose(env, owner, rest[3], 'cancelled') };
    if (rest[4] === 'schedule') return { body: await adminSchedule(request, env, owner, rest[3]) };
  }
  if (rest[1] === 'pilots' && rest[3] === 'seats' && rest.length === 4) return { body: await adminSeatGrant(request, env, owner, rest[2]) };
  if (rest[1] === 'pilots' && rest[3] === 'seats' && rest[5] === 'revoke' && rest.length === 6) return { body: await adminSeatRevoke(env, owner, rest[2], rest[4]) };
  if (rest[1] === 'pilots' && rest[3] === 'assign' && rest.length === 4) return { body: await adminAssign(request, env, owner, rest[2]) };
  if (rest[1] === 'completions' && rest[3] === 'revoke' && rest.length === 4) return { body: await adminRevokeCompletion(env, owner, rest[2]) };
  throw bad('HQ route not found', 404);
}
