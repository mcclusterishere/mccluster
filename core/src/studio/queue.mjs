// Overnight queue: a folder of jobs. `studio queue add` drops a job in
// pending/, `studio queue run` works through them one at a time (Task
// Scheduler on the HP, cron on the OVH server) and moves each to done/ or
// failed/ with its result. A lock file keeps two runners from overlapping,
// and jobs left in running/ by a crash go back to pending/ on the next run.

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const STATES = ['pending', 'running', 'done', 'failed'];

export function queueDirs(root) {
  const dirs = Object.fromEntries(STATES.map((s) => [s, join(root, s)]));
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  return dirs;
}

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

export function addJob(root, { episode, shots = null, note = '' }) {
  const dirs = queueDirs(root);
  const episodePath = resolve(episode);
  if (!existsSync(episodePath)) throw new Error(`episode file not found: ${episode}`);
  // Millisecond stamps keep jobs added in the same second in the order they were added.
  const id = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 17)}-${Math.random().toString(36).slice(2, 7)}`;
  const job = { id, episode: episodePath, shots, note, added_at: new Date().toISOString() };
  writeFileSync(join(dirs.pending, `${id}.json`), JSON.stringify(job, null, 2) + '\n');
  return job;
}

export function listJobs(root) {
  const dirs = queueDirs(root);
  const out = {};
  for (const state of STATES) {
    out[state] = readdirSync(dirs[state]).filter((f) => f.endsWith('.json')).sort()
      .map((f) => { try { return JSON.parse(readFileSync(join(dirs[state], f), 'utf8')); } catch { return { id: f, unreadable: true }; } });
  }
  return out;
}

function takeLock(root) {
  const lock = join(root, 'runner.lock');
  if (existsSync(lock)) {
    let held = null;
    try { held = JSON.parse(readFileSync(lock, 'utf8')); } catch { /* stale or partial lock */ }
    if (held && alive(held.pid)) return null;
  }
  writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  return () => rmSync(lock, { force: true });
}

// Parse "06:30" into the next Date at that local time.
export function untilTime(hhmm, now = new Date()) {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) throw new Error('--until wants a time like 06:30');
  const at = new Date(now);
  at.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (at <= now) at.setDate(at.getDate() + 1);
  return at;
}

// work(job) renders it and returns a manifest. Stops starting new jobs after
// `until` or `max` jobs; a job already running is allowed to finish.
export async function runQueue(root, work, { until = null, max = Infinity, log = () => {}, now = () => new Date() } = {}) {
  const dirs = queueDirs(root);
  const release = takeLock(root);
  if (!release) { log({ event: 'queue_busy' }); return { ran: 0, busy: true }; }
  let ran = 0;
  try {
    for (const f of readdirSync(dirs.running).filter((x) => x.endsWith('.json'))) {
      renameSync(join(dirs.running, f), join(dirs.pending, f));
      log({ event: 'queue_requeued', job: f });
    }
    while (ran < max) {
      if (until && now() >= until) { log({ event: 'queue_time_up' }); break; }
      const next = readdirSync(dirs.pending).filter((x) => x.endsWith('.json')).sort()[0];
      if (!next) break;
      const runningPath = join(dirs.running, next);
      renameSync(join(dirs.pending, next), runningPath);
      const job = JSON.parse(readFileSync(runningPath, 'utf8'));
      job.started_at = new Date().toISOString();
      log({ event: 'queue_job_start', job: job.id });
      try {
        const manifest = await work(job);
        job.finished_at = new Date().toISOString();
        job.result = { complete: manifest.complete, video: manifest.output?.video || null, wall_s: manifest.wall_s };
        writeFileSync(join(dirs.done, next), JSON.stringify(job, null, 2) + '\n');
        log({ event: 'queue_job_done', job: job.id, video: job.result.video });
      } catch (error) {
        job.finished_at = new Date().toISOString();
        job.error = { message: error.message, code: error.code || null, detail: error.detail || null };
        writeFileSync(join(dirs.failed, next), JSON.stringify(job, null, 2) + '\n');
        log({ event: 'queue_job_failed', job: job.id, error: error.message });
      }
      rmSync(runningPath, { force: true });
      ran += 1;
    }
  } finally {
    release();
  }
  return { ran, busy: false };
}
