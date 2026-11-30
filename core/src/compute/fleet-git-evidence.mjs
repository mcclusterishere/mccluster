import { execFileSync } from 'node:child_process';

const REPO = 'mcclusterishere/mccluster';
const REF = 'refs/remotes/origin/main';
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
function exactRemote(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['github.com','git.chatgpt-team.site'].includes(url.hostname) &&
      /^\/mcclusterishere\/mccluster(?:\.git)?$/.test(url.pathname) && !url.search && !url.hash;
  } catch { return /^git@github\.com:mcclusterishere\/mccluster(?:\.git)?$/.test(value); }
}
export function readFleetGitEvidence({ env = process.env, run = execFileSync, now = Date.now } = {}) {
  // Only an operator-set local directory, never a path or git argument from a job/client.
  const cwd = env.MCCLUSTER_FLEET_EVIDENCE_REPO_DIR;
  if (env.MCCLUSTER_FLEET_EVIDENCE !== 'staging' || !cwd) return null;
  const inherited = Object.fromEntries(Object.entries(env).filter(([k]) => /^(path|systemroot|home|userprofile|tmpdir|tmp|temp|pathext|lang)$/i.test(k)));
  const childEnv = { ...inherited, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
  const git = (...args) => run('git', ['-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', ...args],
    { cwd, env: childEnv, timeout: 500, maxBuffer: 2048, windowsHide: true, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim();
  try {
    if (!exactRemote(git('config','--local','--get','remote.origin.url'))) return null;
    const baseline = git('rev-parse','--verify',REF+'^{commit}'), head = git('rev-parse','--verify','HEAD^{commit}');
    if (!SHA.test(baseline) || !SHA.test(head)) return null;
    const diverge = /^(\d{1,7})\s+(\d{1,7})$/.exec(git('rev-list','--left-right','--count',baseline+'...'+head));
    if (!diverge || +diverge[1] > 1_000_000 || +diverge[2] > 1_000_000) return null;
    return { repo: REPO, baseline_ref: REF, baseline_sha: baseline, head_sha: head,
      ahead: +diverge[2], behind: +diverge[1], collected_at: new Date(now()).toISOString() };
  } catch { return null; }
}
